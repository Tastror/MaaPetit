"""Controller-cache video tests. No running client, game or desktop access."""
from contextlib import closing
from io import BytesIO
import json
import mmap

import cv2
import numpy as np

from maapetit.agent import task_video as video, video_annotations as annotations


def packet(elapsed, *, record=True, preview=False, step=1):
    header = {
        "width": 320, "height": 180, "step": step, "elapsed": elapsed,
        "settings": {"record": record, "preview": preview, "minutes": 1, "clips": 5},
    }
    return (json.dumps(header) + "\n").encode() + bytes([200]) * (320 * 180 * 3)


def test_preview_without_recording_has_no_output(tmp_path, monkeypatch):
    shown = []
    monkeypatch.setattr(video.Preview, "show", lambda _, image: shown.append(image))
    video.run(BytesIO(packet(0, preview=True, record=False)), tmp_path)
    assert len(shown) == 1
    assert not list(tmp_path.iterdir())
    assert np.all(shown[0][-4:, -42:] == (31, 22, 10))


def test_window_close_notifies_once_keeps_recording_and_allows_reopen(tmp_path, monkeypatch, capsys):
    def dismiss(preview, image):
        preview.dismissed = True

    monkeypatch.setattr(video.Preview, "show", dismiss)
    first = packet(0, preview=True) + packet(0.2, preview=True)
    reopened = packet(0.4, preview=True).replace(b'{"width"', b'{"previewId":1,"width"', 1)
    video.run(BytesIO(first + reopened), tmp_path)
    assert capsys.readouterr().out.splitlines() == ["preview-closed:0", "preview-closed:1"]
    notes, = tmp_path.glob("*.jsonl")
    assert len(notes.read_text().splitlines()) == 3


def test_eof_finalizes_decodable_tail_with_aligned_metadata(tmp_path):
    # A partial last frame must not lose the rest on cancellation.
    source = packet(0) + packet(60, step=2) + packet(60.5, step=3) + packet(61)[:-1]
    video.run(BytesIO(source), tmp_path)
    movie, = tmp_path.glob("*.mp4")
    assert movie.name.startswith("task-") and ".partial" not in movie.name
    log = movie.with_suffix(".jsonl").read_text(encoding="utf-8").splitlines()
    assert [(r["step"], r["frame"]) for r in map(json.loads, log)] == [(2, 0), (3, 3)]
    player = cv2.VideoCapture(str(movie))
    try:
        assert player.get(cv2.CAP_PROP_FRAME_COUNT) == 4
        ok, frame = player.read()
        assert ok and frame.shape == (540, 960, 3)
        assert frame[-6:, -48:].max() < 45
        assert frame[100, 100].min() > 170
    finally:
        player.release()


def test_smaller_window_trims_old_samples_and_replaces_duplicate_ticks():
    image = np.zeros((18, 32, 3), np.uint8)
    with closing(video.new_buffer()) as db:
        for tick in (0, 1, 2, 360, 361):
            video.append(db, image, tick, 5, {})
        video.append(db, image, 361, 1, {})
        assert db.execute("SELECT tick FROM frames ORDER BY tick").fetchall() == [(2,), (360,), (361,)]


def test_annotations_expire_independently_and_idle_publish_is_lazy(monkeypatch):
    now = 100.0
    monkeypatch.setattr(annotations.time, "monotonic", lambda: now)
    with mmap.mmap(-1, 2048) as shared:
        monkeypatch.setattr(annotations, "_channel", lambda: shared)
        annotations.publish("click", ((1 / 0, 0) for _ in range(1)))
        assert annotations.snapshot() == {}
        annotations.publish("boxes", [(2, 3, 8, 9)])
        now += 0.4
        annotations.publish("path", [(10, 20), (30, 40)])
        assert annotations.snapshot()["boxes"] == [(2, 3, 8, 9)]
        now += 0.2
        assert annotations.snapshot() == {"path": [(10, 20), (30, 40)]}
        now += 1
        assert not annotations.snapshot()


def test_marker_layer_is_visible_on_normalized_frame_and_does_not_mutate_source():
    frame = np.full((800, 1280, 3), 200, np.uint8)
    frame[:40] = frame[-40:] = 0
    source = frame.copy()
    image = video.render(frame, 1, 3, {"boxes": [(100, 200, 90, 50)], "click": [(300, 300)]})
    assert image[150, 90, 2] > image[150, 90, 0]
    assert np.all(image[-4:, -40:] == (31, 22, 10))
    assert np.array_equal(source, frame)
