"""Local Windows preview and bounded instant replay of the task controller cache."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing, suppress
import ctypes as ct
from ctypes import wintypes as wt
from datetime import datetime
from functools import cache
from itertools import chain
import json
import os
from pathlib import Path
from queue import Empty, Full, Queue
import sqlite3
import sys
from threading import Lock
from typing import BinaryIO

import cv2
import numpy as np

from maapetit.agent import video_annotations
from maapetit.agent.diagnostics import diagnostic_image
from maapetit.agent.game_view import parse_game_frame
from maapetit.agent.img_types import Frame
from maapetit.agent.navigation.models import NavigationError
from maapetit.paths import app_root

FPS = 6
SIZE = (960, 540)
ICON_PATH = app_root() / "resource" / "task-video.ico"
type PreviewEvent = tuple[int | None, Frame | None] | None
_EVENT_LOCK = Lock()


def _notify(event: str) -> None:
    # The export and window threads share one line-oriented pipe.
    with _EVENT_LOCK:
        print(event, flush=True)


def render(frame, step, elapsed, marks):
    # Normalize first so the UID mask also covers letterboxed and pillarboxed frames.
    viewport, raw = parse_game_frame(frame)
    image, _ = diagnostic_image(viewport.normalize(raw))
    for x, y, w, h in marks.get("boxes", []):
        cv2.rectangle(image, (x, y), (x + w, y + h), (0, 165, 255), 3)
    path = marks.get("path", [])
    for start, end in zip(path, path[1:]):
        cv2.arrowedLine(image, start, end, (255, 230, 10), 3, cv2.LINE_AA, tipLength=0.2)
    for point in marks.get("click", []):
        cv2.circle(image, point, 16, (80, 240, 255), 3, cv2.LINE_AA)
        cv2.drawMarker(image, point, (80, 240, 255))
    cv2.rectangle(image, (0, 682), (1279, 719), (31, 22, 10), -1)
    label = f"PREVIEW     Task {step}     {int(elapsed // 60):02}:{int(elapsed % 60):02}"
    cv2.putText(image, label, (18, 709), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2, cv2.LINE_AA)
    return cv2.resize(image, SIZE, interpolation=cv2.INTER_AREA)


def new_buffer() -> sqlite3.Connection:
    # An unnamed SQLite database spills to a temporary file and reuses deleted
    # pages. No unbounded RAM queue and no persistent raw capture after exit.
    # The reader hands a sealed buffer to the exporter and never touches it again.
    db = sqlite3.connect("", isolation_level=None, check_same_thread=False)
    db.execute("PRAGMA journal_mode=OFF")
    db.execute("CREATE TABLE frames (tick INTEGER PRIMARY KEY, meta TEXT, image BLOB)")
    return db


def append(db, image, tick, minutes, meta):
    ok, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 83])
    if not ok:
        return
    window = max(1, min(30, minutes)) * 60 * FPS
    db.execute("DELETE FROM frames WHERE tick <= ?", (tick - window,))
    db.execute("INSERT OR REPLACE INTO frames VALUES (?, ?, ?)", (tick, json.dumps(meta), data.tobytes()))


def export(db: sqlite3.Connection, folder: Path) -> None:
    rows = db.execute("SELECT tick, meta, image FROM frames ORDER BY tick")
    first = rows.fetchone()
    if first is None:
        return
    name = datetime.now().strftime("task-%Y%m%d-%H%M%S-%f")
    temp = folder / (name + ".partial.mp4")
    notes = temp.with_suffix(".jsonl")
    writer = cv2.VideoWriter(str(temp), cv2.VideoWriter.fourcc(*"mp4v"), FPS, SIZE)
    try:
        with ExitStack() as stack:
            stack.callback(writer.release)
            log = stack.enter_context(notes.open("x", encoding="utf-8"))
            if not writer.isOpened():
                raise OSError("Unable to create the task video")
            previous = None
            cursor = 0
            for tick, meta, jpeg in chain((first,), rows):
                index = tick - first[0]
                # Hold the previous picture across missed samples, keeping log
                # offsets and playback time aligned even if the cache was busy.
                while cursor < index and previous is not None:
                    writer.write(previous)
                    cursor += 1
                previous = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
                writer.write(previous)
                cursor += 1
                print(json.dumps({"frame": index, **json.loads(meta)}), file=log)
        check = cv2.VideoCapture(str(temp))
        try:
            if not check.read()[0]:
                raise OSError("The task video could not be decoded")
        finally:
            check.release()
        # Only final .mp4 names are discoverable by the retention/cleanup UI.
        notes.rename(folder / (name + ".jsonl"))
        temp.rename(folder / (name + ".mp4"))
    finally:
        temp.unlink(missing_ok=True)
        notes.unlink(missing_ok=True)


@cache
def _user32():
    user = ct.WinDLL("user32")
    user.GetForegroundWindow.argtypes = ()
    user.GetForegroundWindow.restype = wt.HWND
    user.SetForegroundWindow.argtypes = (wt.HWND,)
    user.SetForegroundWindow.restype = wt.BOOL
    user.FindWindowW.argtypes = (wt.LPCWSTR, wt.LPCWSTR)
    user.FindWindowW.restype = wt.HWND
    user.GetSystemMetrics.argtypes = (ct.c_int,)
    user.GetSystemMetrics.restype = ct.c_int
    user.GetDpiForWindow.argtypes = (wt.HWND,)
    user.GetDpiForWindow.restype = wt.UINT
    user.GetSystemMetricsForDpi.argtypes = (ct.c_int, wt.UINT)
    user.GetSystemMetricsForDpi.restype = ct.c_int
    user.LoadImageW.restype = wt.HANDLE
    user.LoadImageW.argtypes = (wt.HINSTANCE, wt.LPCWSTR, wt.UINT, ct.c_int, ct.c_int, wt.UINT)
    user.SendMessageW.argtypes = (wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
    user.SendMessageW.restype = ct.c_ssize_t
    user.DestroyIcon.argtypes = (wt.HICON,)
    user.DestroyIcon.restype = wt.BOOL
    return user


def _set_preview_icons(hwnd: int) -> list[int]:
    """Set the caption and taskbar icons on the top-level HighGUI window."""
    if not hwnd or not ICON_PATH.is_file():
        return []
    user = _user32()
    dpi = user.GetDpiForWindow(hwnd) or 96
    icons: list[int] = []
    # Use the native small/large icon sizes at the window's current DPI.
    for kind, metric in ((0, 49), (1, 11)):  # ICON_SMALL/SM_CXSMICON, ICON_BIG/SM_CXICON
        size = user.GetSystemMetricsForDpi(metric, dpi)
        icon = user.LoadImageW(None, str(ICON_PATH), 1, size, size, 0x10)  # IMAGE_ICON, LR_LOADFROMFILE
        if icon:
            user.SendMessageW(hwnd, 0x0080, kind, icon)  # WM_SETICON
            icons.append(icon)
    return icons


class Preview:
    def __init__(self):
        self.title = f"MaaPetit Preview ({os.getpid()})"
        self.visible = False
        self.dismissed = False
        self.icons: list[int] = []

    def close(self):
        if self.visible:
            with suppress(cv2.error):
                cv2.destroyWindow(self.title)
            self.visible = False
        for icon in self.icons:
            _user32().DestroyIcon(icon)
        self.icons.clear()

    def pump(self):
        try:
            cv2.waitKey(1)
            if cv2.getWindowProperty(self.title, cv2.WND_PROP_VISIBLE) >= 1:
                return
        except cv2.error:
            pass  # The native window may have been destroyed during waitKey.
        self.close()
        self.dismissed = True

    def show(self, image):
        if self.dismissed:
            return
        try:
            if not self.visible:
                user = _user32()
                before = user.GetForegroundWindow()
                cv2.namedWindow(self.title, cv2.WINDOW_NORMAL)
                self.visible = True
                cv2.resizeWindow(self.title, 560, 315)
                cv2.moveWindow(self.title, max(0, user.GetSystemMetrics(0) - 600), 24)
                cv2.setWindowProperty(self.title, cv2.WND_PROP_TOPMOST, 1)
                hwnd = user.FindWindowW(None, self.title)
                if hwnd and before and user.GetForegroundWindow() == hwnd:
                    user.SetForegroundWindow(before)
                if hwnd:
                    self.icons = _set_preview_icons(hwnd)
            cv2.imshow(self.title, image)
        except (OSError, cv2.error):
            self.close()
            self.dismissed = True


def _save(db: sqlite3.Connection, folder: Path, clips: int) -> None:
    with closing(db):
        export(db, folder)
    _notify(f"recording-saved:{clips}")


def _read(stream: BinaryIO, folder: Path, frames: Queue[PreviewEvent], pool: ThreadPoolExecutor) -> None:
    """Read complete packets off the UI thread. Only preview frames may be dropped."""
    db = None
    saving = None
    clips = 5
    last_preview = None
    try:
        while header := stream.readline(1024):
            data = json.loads(header)
            settings = data["settings"]
            clips = settings["clips"]
            if not settings["record"] and db is not None:
                # Bound outstanding exports to one while leaving the window intact.
                if saving is not None:
                    saving.result()
                saving = pool.submit(_save, db, folder, clips)
                db = None
            if not settings["preview"] and last_preview is not None:
                frames.put((None, None))
                last_preview = None
            if "width" not in data:
                continue  # A switch changed while the controller cache was empty.
            width, height = data["width"], data["height"]
            if not (0 < width <= 8192 and 0 < height <= 8192):
                raise ValueError("Invalid frame dimensions")
            pixels = stream.read(width * height * 3)
            if len(pixels) != width * height * 3:
                break
            frame = np.frombuffer(pixels, np.uint8).reshape(height, width, 3)
            elapsed, step = data["elapsed"], data["step"]
            marks = video_annotations.snapshot()
            try:
                image = render(frame, step, elapsed, marks)
            except NavigationError:
                continue
            if settings["preview"]:
                preview_id = data.get("previewId", 0)
                item = (preview_id, image)
                if preview_id != last_preview:
                    frames.put(item)  # Never displace an earlier close or reopen.
                    last_preview = preview_id
                else:
                    try:
                        frames.put_nowait(item)
                    except Full:
                        with suppress(Empty):
                            frames.get_nowait()
                        frames.put_nowait(item)
            if settings["record"]:
                if db is None:
                    db = new_buffer()
                meta = {"elapsed": round(elapsed, 3), "step": step, "marks": marks}
                append(db, image, int(elapsed * FPS), settings["minutes"], meta)
    finally:
        frames.put(None)
        if saving is not None:
            saving.result()
        if db is not None:
            _save(db, folder, clips)


def run(stream: BinaryIO, folder: Path) -> None:
    preview = Preview()
    preview_id = None
    frames: Queue[PreviewEvent] = Queue(maxsize=1)
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="task-video") as pool:
        reader = pool.submit(_read, stream, folder, frames, pool)
        try:
            while True:
                if preview.visible:
                    preview.pump()
                    if preview.dismissed:
                        _notify(f"preview-closed:{preview_id}")
                try:
                    item = frames.get(timeout=0.02 if preview.visible else None)
                except Empty:
                    continue
                if item is None:
                    break
                generation, image = item
                if generation is None:
                    preview.close()
                if generation != preview_id:
                    preview_id = generation
                    preview.dismissed = False
                if image is not None and not preview.dismissed:
                    preview.show(image)
                    if preview.dismissed:
                        _notify(f"preview-closed:{preview_id}")
        finally:
            preview.close()
        reader.result()


if __name__ == "__main__":
    cv2.setNumThreads(1)
    run(sys.stdin.buffer, app_root() / "recordings" / "task-video")
