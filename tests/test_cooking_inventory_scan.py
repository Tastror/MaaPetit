"""扫描料理库存（重构版）: tally, record writing, L3 walk and L2 detectors."""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import cv2
import numpy as np

from maapetit.agent import cuisine_record
from maapetit.agent.backpack_record import INGREDIENTS, backpack_path, read_backpack, write_section
from maapetit.agent.cuisine_record import (
    Collected,
    CuisineRecordError,
    MaterialIndex,
    apply_recipe_scan,
    carried_counts,
    clean_unresolved,
    default_account_key,
    read_collected,
    read_record,
    record_path,
    replace_inventory,
)
from maapetit.agent.game_view import hud_x
from maapetit.agent.next.l1 import STALE, Command, Observation, Sent, TextHit
from maapetit.agent.next.l1.overlay import MAX_PICTURES, _thumbnails, guarded
from maapetit.agent.next.l2 import Cell, CookingInventoryVision, DetectionFailed, PageCells, RankMatcher
from maapetit.agent.next.l2.cooking_inventory import (
    COLUMN_X,
    CROP,
    LIST_BACKGROUND,
    MAX_PAGE_SHIFT,
    PAGE_SHIFT,
    CATALOG_ROI,
    RING_RADIUS,
    ROW_PITCH,
    SCROLL_VIEW,
    STALE_LOOKS,
    TRACK_X,
    VIEW_BOTTOM,
    VIEW_TOP,
    DigitReader,
    cell_centers,
    inventory_thumb,
)
from maapetit.agent.next.l2.cooking_ingredients import SWATCHES
from maapetit.agent.next.l3 import CookingMacros, MacroFailed, PageReading
from maapetit.agent.next.l3.cooking import PageGrid, ShiftEstimate, place, row_offsets
from maapetit.agent.next.l4.cooking_inventory_scan import (
    FailurePictures,
    InventoryScan,
    InventoryTally,
    scan_inventory,
    write_refusal,
)
from maapetit.agent.task_control import TaskStopped

ROOT = Path(__file__).resolve().parents[1]
MATERIALS = MaterialIndex([
    {"id": 41002, "name": "草鱼", "quality": 0},
    {"id": 30001, "name": "小麦", "quality": 1},
    {"id": 50270, "name": "竹子", "quality": 0},
    {"id": 30109, "name": "竹子", "quality": 1},
])


def cell(name, count, *, rank=0, stars=0, y=171, column=0, clipped=None, image=None):
    return Cell(rank, name, stars, count, (COLUMN_X[column], y), clipped, image)


def page(number, *placed):
    """A placed page: ``placed`` is ((row, column), cell) pairs."""
    return PageReading(number, tuple(c for _, c in placed), tuple(slot for slot, _ in placed))


def count_crop(text, *, occluder=False):
    """An 80x80 stack crop with ``text`` drawn where the game puts the count."""
    crop = np.full((80, 80, 3), (203, 203, 198), np.uint8)
    spots = (CROP + DigitReader.SINGLE,) if len(text) == 1 else (CROP + DigitReader.TENS, CROP + DigitReader.UNITS)
    for digit, x in zip(text, spots):
        origin = (round(x - 4), round(CROP + DigitReader.CENTER_Y + 5))
        cv2.putText(crop, digit, origin, cv2.FONT_HERSHEY_SIMPLEX, 0.38, (235, 240, 245), 3, cv2.LINE_AA)
        cv2.putText(crop, digit, origin, cv2.FONT_HERSHEY_SIMPLEX, 0.38, (60, 70, 85), 1, cv2.LINE_AA)
    if occluder:  # a fin reaching into the count area from the left
        cv2.ellipse(crop, (CROP + 10, CROP + 12), (6, 4), 30, 0, 360, (150, 110, 120), -1)
    return crop


class TallyTest(unittest.TestCase):
    def test_a_stack_on_two_pages_is_counted_once(self):
        tally = InventoryTally()
        tally.add(page(1, ((0, 0), cell("草鱼", 3, stars=1)), ((0, 1), cell("小麦", 12, rank=1))))
        tally.add(page(2, ((0, 1), cell("小麦", 12, rank=1)), ((0, 2), cell("草鱼", 2, stars=2))))
        items, unresolved, unknown = tally.items(MATERIALS)
        self.assertEqual(items, {"41002": [3, 2, 0], "30001": [12]})
        self.assertEqual((unresolved, unknown), ([], []))

    def test_two_alike_stacks_are_both_counted(self):
        # Same ingredient, stars and quality in two slots: a key by name kept only the larger one.
        tally = InventoryTally()
        tally.add(page(1, ((0, 0), cell("草鱼", 3, stars=1)), ((0, 1), cell("草鱼", 5, stars=1))))
        tally.add(page(2, ((0, 1), cell("草鱼", 5, stars=1))))
        self.assertEqual(tally.items(MATERIALS)[0], {"41002": [8, 0, 0]})

    def test_two_readings_of_one_slot_that_disagree_are_not_guessed(self):
        # The overlap used to keep the larger count. Neither reading is trusted now.
        tally = InventoryTally()
        tally.add(page(1, ((0, 0), cell("小麦", 3, rank=1))))
        failures = tally.add(page(2, ((0, 0), cell("小麦", 12, rank=1))))
        self.assertEqual([f.kind for f in failures], ["count"])
        self.assertIn("数量不同（3 / 12）", failures[0].label)
        items, unresolved, _ = tally.items(MATERIALS)
        self.assertEqual(items, {})
        self.assertEqual(unresolved, [{"rank": 1, "stars": 0, "count": None}])
        self.assertEqual(tally.conflicts, 1)

    def test_unnamed_stacks_are_counted_by_slot(self):
        # Two unnamed stacks with the same rank, stars and count used to count as one.
        tally = InventoryTally()
        picture = np.zeros((80, 80, 3), np.uint8)
        first = tally.add(page(1, ((0, 0), cell(None, 3, image=picture)), ((0, 1), cell(None, 3, image=picture))))
        again = tally.add(page(2, ((0, 1), cell(None, 3, image=picture))))
        self.assertEqual((len(first), again), (2, []))
        self.assertEqual(tally.unnamed, 2)
        self.assertEqual(tally.items(MATERIALS)[1], [{"rank": 0, "stars": 0, "count": 3}] * 2)
        self.assertEqual(len(tally.open_pictures()), 2)

    def test_star_stacks_fill_one_array_per_material(self):
        tally = InventoryTally()
        tally.add(page(1, ((0, 0), cell("草鱼", 5, stars=1)), ((0, 1), cell("草鱼", 2, stars=2)),
                       ((0, 2), cell("草鱼", 1, stars=3))))
        self.assertEqual(tally.items(MATERIALS)[0], {"41002": [5, 2, 1]})

    def test_a_star_stack_with_unseen_stars_stays_unknown(self):
        tally = InventoryTally()
        tally.add(page(1, ((0, 0), cell("草鱼", 5, stars=1)), ((0, 1), cell("草鱼", 2))))
        items, unresolved, _ = tally.items(MATERIALS)
        self.assertEqual(items, {"41002": [5, 0, 0]})
        self.assertEqual(unresolved, [{"rank": 0, "stars": 0, "count": 2, "material": "41002"}])
        # One page missing the star marks and another showing them make one reading.
        tally = InventoryTally()
        tally.add(page(1, ((0, 0), cell("草鱼", 2))))
        tally.add(page(2, ((0, 0), cell("草鱼", 2, stars=2))))
        self.assertEqual(tally.items(MATERIALS)[:2], ({"41002": [0, 2, 0]}, []))

    def test_duplicate_names_are_told_apart_by_rank(self):
        tally = InventoryTally()
        tally.add(page(1, ((0, 0), cell("竹子", 4, rank=0)), ((0, 1), cell("竹子", 7, rank=1))))
        self.assertEqual(tally.items(MATERIALS)[0], {"50270": [4], "30109": [7]})

    def test_unreadable_cells_are_reported_not_guessed(self):
        tally = InventoryTally()
        picture = np.zeros((80, 80, 3), np.uint8)
        failures = tally.add(page(1, ((0, 0), cell(None, 3, image=picture)),
                                  ((0, 1), cell("小麦", None, rank=1, image=picture)),
                                  ((0, 2), cell("杏鲍菇", 2, rank=1))))
        self.assertEqual([f.kind for f in failures], ["icon", "count"])
        self.assertEqual(failures[1].label, "小麦的数量没读清")
        self.assertEqual(len(tally.open_pictures()), 2)
        self.assertEqual(tally.add(page(2, ((0, 0), cell(None, 3, image=picture)))), [])  # already reported
        items, unresolved, unknown = tally.items(MATERIALS)
        self.assertEqual(items, {})
        self.assertEqual(unknown, ["杏鲍菇"])
        self.assertEqual(unresolved, [
            {"rank": 0, "stars": 0, "count": 3},
            {"rank": 1, "stars": 0, "count": None, "material": "30001"},
            {"rank": 1, "stars": 0, "count": 2, "name": "杏鲍菇"},
        ])
        # A later page that reads the number resolves the earlier miss.
        tally.add(page(3, ((0, 1), cell("小麦", 9, rank=1))))
        self.assertEqual(tally.uncounted, 0)
        self.assertEqual(len(tally.open_pictures()), 1)

    def test_a_slot_no_page_showed_is_unknown(self):
        tally = InventoryTally()
        tally.add(page(1, ((0, 0), cell("草鱼", 1, stars=1)), ((0, 2), cell("草鱼", 1, stars=2)),
                       ((1, 0), cell("小麦", 4, rank=1))))
        self.assertEqual(tally.gaps(), [(0, 1), (0, 3)])  # (1, 1) and on are past the last stack
        unresolved = tally.items(MATERIALS)[1]
        self.assertEqual(unresolved, [{"rank": None, "stars": 0, "count": None}] * 2)

    def test_a_gap_says_whether_a_page_showed_its_row(self):
        from maapetit.agent.next.l4.cooking_inventory_scan import explain_gaps

        lines = explain_gaps([(2, 1), (2, 3), (9, 0)], {1: (0, 6), 2: (2, 8), 3: (10, 16)})
        self.assertEqual(lines, ["第 3 行第 2、4 格没有找到格子：第 1、2 屏认出的行范围包括这一行，可能是格子的外圈没认出来。",
                                 "第 10 行第 1 格没有找到格子：没有哪一屏认出的行范围包括这一行，可能是翻页时行数算错了，也可能是某一屏首尾整行都没认出来。"])

    def test_recount_fills_uncounted_stacks_from_their_pictures(self):
        tally = InventoryTally()
        picture = np.zeros((80, 80, 3), np.uint8)
        tally.add(page(1, ((0, 0), cell("草鱼", None, stars=3, image=picture)), ((0, 1), cell("小麦", None, rank=1))))
        resolved = tally.recount(lambda image: 7)
        self.assertEqual(resolved, [("草鱼", 3, 7)])  # 小麦 has no picture to reread
        self.assertEqual(tally.uncounted, 1)
        self.assertEqual(tally.items(MATERIALS)[0], {"41002": [0, 0, 7]})

    def test_failure_pictures_are_saved_for_the_log(self):
        with tempfile.TemporaryDirectory() as root:
            save = FailurePictures(Path(root))
            failure = InventoryTally().add(page(4, ((0, 0), cell(None, 3, image=np.zeros((80, 80, 3), np.uint8)))))[0]
            path = save(4, failure)
            self.assertTrue(path.startswith("debug/cooking_inventory_scan/") and path.endswith("p04-icon-01.png"))
            self.assertTrue((Path(root) / path).is_file())

    def test_only_a_partial_scan_that_saw_nothing_is_not_written(self):
        scan = InventoryScan("default", {}, [{"rank": 0, "stars": 0, "count": None}], True, None, 1, [])
        self.assertIsNone(write_refusal(scan))  # unread stacks go into the record as unknown
        partial = InventoryScan("default", {"41002": [1]}, [], False, "对不上", 1, [])
        self.assertIsNone(write_refusal(partial))
        self.assertIn("对不上", write_refusal(InventoryScan("default", {}, [], False, "对不上", 0, [])) or "")


class DigitReaderTest(unittest.TestCase):
    def setUp(self):
        self.reader = DigitReader()
        for value in (*range(2, 10), 10, 11, 20, 31, 45, 67, 89, 12, 30):
            self.reader.learn(count_crop(str(value)), value)
            self.reader.learn(count_crop(str(value)), value)

    def test_reads_a_count_a_fin_overlaps(self):
        self.assertTrue(self.reader.ready())
        self.assertEqual(self.reader.read(count_crop("7", occluder=True), True), 7)
        self.assertEqual(self.reader.read(count_crop("46", occluder=False), True), 46)

    def test_no_number_means_one_item_only_without_ink(self):
        blank = count_crop("")
        self.assertEqual(self.reader.read(blank, None), 1)
        self.assertIsNone(self.reader.read(blank, True))

    def test_refuses_numbers_no_stack_shows(self):
        # One unit shows no number, and no count starts with a zero.
        self.assertIsNone(self.reader.read(count_crop("05"), True))
        self.assertIsNone(self.reader.read(count_crop("1"), True))
        self.assertIsNone(self.reader.read(count_crop("0"), True))
        self.assertEqual(self.reader.read(count_crop("10"), True), 10)

    def test_learns_nothing_from_a_number_no_stack_shows(self):
        reader = DigitReader()
        for value in (0, 1, 100, 5):
            reader.learn(count_crop(str(value)), value)
        self.assertEqual({digit: len(samples) for digit, samples in reader._samples.items() if samples}, {"5": 1})

    def test_waits_until_every_digit_was_seen(self):
        reader = DigitReader()
        reader.learn(count_crop("7"), 7)
        self.assertFalse(reader.ready())
        self.assertIsNone(reader.read(count_crop("7"), True))


class RecordTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.root = Path(self.dir.name)

    def tearDown(self):
        self.dir.cleanup()

    def test_inventory_replaces_only_the_inventory(self):
        path = record_path("CN:123456789", self.root)
        path.parent.mkdir(parents=True)
        sample = json.loads((ROOT / "client/tests/fixtures/cuisine-record-sample.json").read_text(encoding="utf-8"))
        path.write_text(json.dumps(sample, ensure_ascii=False), encoding="utf-8")
        record = replace_inventory("CN:123456789", {"41002": [1, 2, 3]}, root=self.root)
        self.assertEqual(record["recipes"], sample["recipes"])
        self.assertEqual(record["cooking_level"], sample["cooking_level"])
        saved = read_record("CN:123456789", self.root)
        self.assertEqual(saved["inventory"]["items"], {"41002": [1, 2, 3]})
        self.assertEqual(saved["inventory"]["source"], "scan")
        self.assertTrue((self.root / "config/cuisine/store.lock").exists())
        # The sample holds its ingredients itself, as before the backpack: they moved out of it.
        self.assertNotIn("inventory", json.loads(path.read_text(encoding="utf-8")))

    def old_record(self, key="CN:123456789"):
        """A record written before the backpack, with its ingredients in the own file."""
        path = record_path(key, self.root)
        path.parent.mkdir(parents=True, exist_ok=True)
        inventory = {"items": {"41002": [1, 0, 2]}, "source": "scan", "updated_at": "2026-12-01T08:00:00Z",
                     "unresolved": [{"rank": 1, "stars": 0, "count": None}]}
        path.write_text(json.dumps({"schema_version": 1, "cooking_level": 4, "recipes": {}, "inventory": inventory,
                                    "collected": None, "updated_at": "2026-12-01T08:00:00Z"}), encoding="utf-8")
        return path, inventory

    def test_old_ingredients_move_to_the_backpack_with_the_first_write(self):
        key = "CN:123456789"
        path, inventory = self.old_record()
        self.assertEqual(read_record(key, self.root)["inventory"], inventory)  # read where they are
        self.assertFalse(backpack_path(self.root, key).exists())
        apply_recipe_scan(key, {"菌菇汤": 2}, [], None, root=self.root)  # a write that is not about them
        self.assertEqual(read_backpack(self.root, key)["sections"][INGREDIENTS], inventory)
        self.assertNotIn("inventory", json.loads(path.read_text(encoding="utf-8")))
        record = read_record(key, self.root)
        self.assertEqual(record["inventory"], inventory)
        self.assertEqual(record["cooking_level"], 4)

    def test_the_backpack_wins_over_ingredients_left_in_the_old_place(self):
        # A move cut short after its first half: the backpack is written, the own file not yet.
        key = "CN:123456789"
        path, _ = self.old_record()
        write_section(self.root, key, INGREDIENTS, {"items": {"41002": [9]}, "source": "scan", "updated_at": None}, "2026-12-02T00:00:00Z")
        record = read_record(key, self.root)
        self.assertEqual(record["inventory"]["items"], {"41002": [9]})
        self.assertEqual(record["updated_at"], "2026-12-02T00:00:00Z")
        apply_recipe_scan(key, {"菌菇汤": 2}, [], None, root=self.root)
        self.assertEqual(read_record(key, self.root)["inventory"]["items"], {"41002": [9]})
        self.assertNotIn("inventory", json.loads(path.read_text(encoding="utf-8")))

    def test_only_the_file_that_changes_is_written(self):
        key = "CN:123456789"
        replace_inventory(key, {"41002": [1]}, root=self.root)
        self.assertFalse(record_path(key, self.root).exists())
        write_section(self.root, key, "furniture", {"items": {"1": [2]}}, "2026-12-02T00:00:00Z")
        before = backpack_path(self.root, key).stat().st_mtime_ns
        apply_recipe_scan(key, {"菌菇汤": 2}, [], None, root=self.root)
        self.assertEqual(backpack_path(self.root, key).stat().st_mtime_ns, before)
        replace_inventory(key, {"41002": [3]}, root=self.root)  # the other sections stay
        self.assertEqual(read_backpack(self.root, key)["sections"]["furniture"], {"items": {"1": [2]}})

    def test_a_backpack_in_an_unknown_format_is_refused_and_kept(self):
        key = "CN:123456789"
        path = backpack_path(self.root, key)
        path.parent.mkdir(parents=True)
        for text in ('{"schema_version": 9, "sections": {}}', '{"schema_version": 1}', "[]", "{"):
            path.write_text(text, encoding="utf-8")
            with self.subTest(text=text):
                with self.assertRaises(CuisineRecordError):
                    read_record(key, self.root)
                with self.assertRaises(CuisineRecordError):
                    replace_inventory(key, {"41002": [1]}, root=self.root)
                self.assertEqual(path.read_text(encoding="utf-8"), text)

    def test_unknown_files_and_bad_items_are_refused(self):
        path = record_path("default", self.root)
        path.parent.mkdir(parents=True)
        path.write_text('{"schema_version": 9}', encoding="utf-8")
        with self.assertRaises(CuisineRecordError):
            replace_inventory("default", {}, root=self.root)
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {"schema_version": 9})
        with self.assertRaises(CuisineRecordError):
            replace_inventory("CN:123456789", {"fish": [1]}, root=self.root)
        with self.assertRaises(CuisineRecordError):
            replace_inventory("CN:123456789", {"41002": [1, 2, 3, 4]}, root=self.root)

    def test_a_complete_scan_records_unread_stacks_and_replaces_the_rest(self):
        unread = [{"rank": 1, "stars": 2, "count": None}, {"rank": None, "stars": 0, "count": None},
                  {"rank": 0, "stars": 0, "count": 3, "material": "41002"}, {"rank": 2, "stars": 1, "count": 4, "name": "怪鱼"}]
        replace_inventory("CN:123456789", {"41002": [1, 0, 0], "30001": [5]}, root=self.root)
        replace_inventory("CN:123456789", {"41002": [0, 2, 0]}, root=self.root, unresolved=unread)
        inventory = read_record("CN:123456789", self.root)["inventory"]
        self.assertEqual(inventory["items"], {"41002": [0, 2, 0]})  # 30001 is gone: the whole list was seen
        self.assertEqual(inventory["unresolved"], unread)
        self.assertNotIn("coverage", inventory)
        self.assertNotIn("carried", inventory)

    def test_a_partial_scan_keeps_what_it_did_not_see(self):
        key = "CN:123456789"
        replace_inventory(key, {"41002": [5, 2, 1], "30001": [7], "50270": [3]}, root=self.root)
        first = read_record(key, self.root)["inventory"]["updated_at"]
        # This scan saw 41002 at 2 stars and 30001 only: the other levels keep their old counts.
        replace_inventory(key, {"41002": [0, 4, 0], "30001": [6]}, root=self.root, complete=False)
        inventory = read_record(key, self.root)["inventory"]
        self.assertEqual(inventory["coverage"], "partial")
        self.assertEqual(inventory["items"], {"41002": [0, 4, 0], "30001": [6]})
        self.assertEqual(inventory["carried"], {"41002": [5, 0, 1], "50270": [3]})
        self.assertEqual(inventory["carried_at"], first)
        # A second partial scan carries them on with their first time; a complete one drops them.
        replace_inventory(key, {"30001": [2]}, root=self.root, complete=False)
        inventory = read_record(key, self.root)["inventory"]
        self.assertEqual(inventory["carried"], {"41002": [5, 4, 1], "50270": [3]})
        self.assertEqual(inventory["carried_at"], first)
        replace_inventory(key, {"30001": [2]}, root=self.root)
        inventory = read_record(key, self.root)["inventory"]
        self.assertEqual(set(inventory), {"items", "source", "updated_at"})

    def test_empty_parts_of_the_inventory_are_left_out(self):
        # Like cuisine.rs: unresolved, carried and carried_at are written only when they hold something.
        key = "CN:123456789"
        replace_inventory(key, {"41002": [1]}, root=self.root, unresolved=[])
        self.assertEqual(set(read_record(key, self.root)["inventory"]), {"items", "source", "updated_at"})
        replace_inventory(key, {"41002": [2]}, root=self.root, complete=False)  # nothing else to carry
        self.assertEqual(set(read_record(key, self.root)["inventory"]), {"items", "source", "updated_at", "coverage"})

    def test_carried_counts_skip_bad_or_mismatched_entries(self):
        previous = {"items": {"41002": [1, 2, 3], "x": [1], "30001": [1, 2]}, "updated_at": "2026-12-01T00:00:00Z"}
        self.assertEqual(carried_counts(previous, {"30001": [9]}), ({"41002": [1, 2, 3]}, "2026-12-01T00:00:00Z"))
        self.assertEqual(carried_counts(None, {}), ({}, None))
        # A complete record's leftovers under "carried" are not real counts.
        stale = {"items": {}, "carried": {"41002": [1]}, "updated_at": "2026-12-02T00:00:00Z"}
        self.assertEqual(carried_counts(stale, {}), ({}, None))

    def test_unread_stacks_are_validated(self):
        for bad in ({"rank": 4, "stars": 0, "count": None}, {"rank": 0, "stars": 4, "count": None},
                    {"rank": 0, "stars": 0, "count": -1}, {"rank": 0, "stars": 0, "count": None, "material": "fish"},
                    {"rank": 0, "stars": 0, "count": None, "name": ""}):
            with self.assertRaises(CuisineRecordError, msg=str(bad)):
                replace_inventory("CN:123456789", {}, root=self.root, unresolved=[bad])
        self.assertFalse(backpack_path(self.root, "CN:123456789").exists())

    def test_an_unread_stack_that_is_not_an_object_is_refused(self):
        for bad in (123, "bad", None, ["rank", 0]):
            with self.subTest(bad=bad), self.assertRaises(CuisineRecordError):
                clean_unresolved([{"rank": 0, "stars": 0, "count": None}, bad])  # type: ignore[list-item]
        with self.assertRaises(CuisineRecordError):
            replace_inventory("CN:123456789", {}, root=self.root, unresolved=[123])  # type: ignore[list-item]
        self.assertFalse(backpack_path(self.root, "CN:123456789").exists())


class FakeMsvcrt:
    """``msvcrt.locking`` as Windows does it, next to a client that may hold the lock: each call
    is recorded with the file position and size it saw. A held lock makes ``LK_LOCK`` give up
    (after its 10 tries) with ``OSError``; the real Rust lock would also refuse any write."""

    LK_UNLCK, LK_LOCK, LK_NBLCK, LK_RLCK, LK_NBRLCK = range(5)

    def __init__(self, *, held=False):
        self.held = held
        self.calls = []

    def locking(self, fd, mode, nbytes):
        self.calls.append((mode, nbytes, os.lseek(fd, 0, os.SEEK_CUR), os.fstat(fd).st_size))
        if mode == self.LK_LOCK and self.held:
            raise OSError(36, "Resource deadlock avoided")


class StoreLockTest(unittest.TestCase):
    """The lock order on Windows, with ``msvcrt`` simulated (Linux cannot take a Windows lock)."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.root = Path(self.dir.name)
        self.lock = self.root / "config/cuisine/store.lock"

    def tearDown(self):
        self.dir.cleanup()

    def write(self, fake):
        with patch.object(cuisine_record, "_WINDOWS", True), patch.dict(sys.modules, {"msvcrt": fake}):
            return replace_inventory("CN:123456789", {"41002": [1]}, root=self.root)

    def test_byte_zero_is_locked_before_the_file_is_touched(self):
        fake = FakeMsvcrt()
        self.write(fake)
        # Lock and unlock one byte at offset 0 of the client's empty lock file, never writing to it.
        self.assertEqual(fake.calls, [(FakeMsvcrt.LK_LOCK, 1, 0, 0), (FakeMsvcrt.LK_UNLCK, 1, 0, 0)])
        self.assertEqual(self.lock.stat().st_size, 0)
        self.assertEqual(read_record("CN:123456789", self.root)["inventory"]["items"], {"41002": [1]})

    def test_a_lock_the_client_keeps_refuses_the_write(self):
        fake = FakeMsvcrt(held=True)
        with self.assertRaises(CuisineRecordError) as raised:
            self.write(fake)
        self.assertIn("10 秒", str(raised.exception))
        self.assertEqual([call[0] for call in fake.calls], [FakeMsvcrt.LK_LOCK])  # nothing to unlock
        self.assertFalse(backpack_path(self.root, "CN:123456789").exists())

    def test_collected_list_is_read_and_kept_by_inventory_writes(self):
        self.assertIsNone(read_collected("CN:123456789", self.root))
        path = record_path("CN:123456789", self.root)
        path.parent.mkdir(parents=True)
        record = {"schema_version": 1, "cooking_level": None, "recipes": {}, "inventory": None,
                  "collected": {"items": ["41002", "30001"], "categories": ["aquatic", "crop", "land"],
                                "source": "album", "updated_at": None}, "updated_at": None}
        path.write_text(json.dumps(record), encoding="utf-8")
        self.assertEqual(read_collected("CN:123456789", self.root),
                         Collected(frozenset({41002, 30001}), frozenset({"aquatic", "crop"})))
        replace_inventory("CN:123456789", {"41002": [1]}, root=self.root)
        self.assertEqual(read_record("CN:123456789", self.root)["collected"]["items"], ["41002", "30001"])

    def test_candidates_keep_the_rank_and_drop_uncollected_covered_ingredients(self):
        index = MaterialIndex([
            {"id": 41002, "name": "草鱼", "quality": 0, "category": "aquatic"},
            {"id": 41003, "name": "鲫鱼", "quality": 0, "category": "aquatic"},
            {"id": 30001, "name": "小麦", "quality": 1, "category": "crop"},
            {"id": 60001, "name": "香菇", "quality": 0, "category": "forage"},
        ])
        self.assertEqual(index.candidates(), {0: frozenset({"草鱼", "鲫鱼", "香菇"}), 1: frozenset({"小麦"})})
        # Only the aquatic list is known: 鲫鱼 was never collected; crops and forage stay open.
        narrowed = index.candidates(Collected(frozenset({41002}), frozenset({"aquatic"})))
        self.assertEqual(narrowed, {0: frozenset({"草鱼", "香菇"}), 1: frozenset({"小麦"})})

    def test_default_key_follows_the_client(self):
        self.assertEqual(default_account_key(self.root), "default")
        (self.root / "config/cuisine/CN").mkdir(parents=True)
        (self.root / "config/cuisine/CN/987654321.json").write_text("{}", encoding="utf-8")
        self.assertEqual(default_account_key(self.root), "CN:987654321")
        write_section(self.root, "CN:111222333", INGREDIENTS, None, "2026-12-02T00:00:00Z")  # a backpack alone counts
        self.assertEqual(default_account_key(self.root), "CN:111222333")
        (self.root / "config/accounts").mkdir(parents=True)
        (self.root / "config/accounts/index.json").write_text('{"active_game_account": "CN:123456789"}', encoding="utf-8")
        self.assertEqual(default_account_key(self.root), "CN:123456789")


class FakeList:
    """A scripted 全部 list for the walk: rows of stacks under a content offset, a thumb that
    follows the offset, a mode sequence and the tray count. Rows hold (rank, name, stars, count)."""

    THUMB = 63

    def __init__(self, rows, *, step=PAGE_SHIFT, thumbless=False, fits=True, modes=("free",), selected=0,
                 thumb_scale=1.0, stop_at_page=None, stuck_at=0.0):
        self.rows = rows
        self.step = step
        self.thumbless = thumbless
        self.fits = fits
        self.modes = list(modes)
        self.selected = selected
        self.thumb_scale = thumb_scale
        self.stop_at_page = stop_at_page
        self.offset = stuck_at  # where the rewind stops: 0 is the top of the list
        self.offsets = {}
        self.pages_read = 0
        self.toggles = 0
        self.stale_toggles = 0
        self.looks = 0
        self.stopped = False
        self.logs = []
        last = 171 + (len(rows) - 1) * ROW_PITCH + RING_RADIUS + 12 if rows else 0
        self.end = max(0.0, last - VIEW_BOTTOM)

    def observe(self):
        self.looks += 1
        observation = Observation(np.zeros((720, 1280, 3), np.uint8))
        self.offsets[observation.seq] = self.offset
        return observation

    def mode(self, observation):
        return self.modes.pop(0) if len(self.modes) > 1 else self.modes[0]

    def toggle_mode(self, observation):
        if self.stale_toggles:
            self.stale_toggles -= 1
            return STALE  # nothing sent: the mode stays
        self.toggles += 1
        self.modes = ["free"]
        return Command(Sent.SENT)

    def wait(self, seconds):
        pass

    def log(self, text):
        self.logs.append(text)

    def account_key(self, observation):
        return None

    def select_category(self, target, label):
        return self.observe()

    def set_candidates(self, candidates):
        self.candidates = candidates

    def read_count(self, image):
        return None

    def thumb(self, observation):
        if self.thumbless:
            return None
        top = 137 + round(self.offsets[observation.seq] * self.thumb_scale * self.THUMB / SCROLL_VIEW)
        return top, top + self.THUMB - 1

    content_shift = staticmethod(CookingInventoryVision.content_shift)

    def fits_one_screen(self, observation, cells):
        return self.fits

    def scroll(self, observation, *, upward=False):
        offset = self.offsets[observation.seq]
        if upward:
            if offset == self.offset == 0 or offset < ROW_PITCH:
                return observation
            self.offset = 0.0
            return self.observe()
        if self.thumbless or offset >= self.end:
            return None
        self.offset = min(self.end, offset + self.step)
        return self.observe()

    def cells(self, observation):
        self.pages_read += 1
        if self.pages_read == self.stop_at_page:
            self.stopped = True
            raise TaskStopped("任务已停止")  # as CookingInventoryVision.cells does mid-page
        offset = self.offsets[observation.seq]
        found = []
        for row, stacks in enumerate(self.rows):
            y = round(171 + row * ROW_PITCH - offset)
            if y + RING_RADIUS < VIEW_TOP + 22 or y - RING_RADIUS > VIEW_BOTTOM - 22:
                continue
            clipped = "top" if y - RING_RADIUS < VIEW_TOP else "bottom" if y + RING_RADIUS > VIEW_BOTTOM else None
            for column, (rank, name, stars, count) in enumerate(stacks):
                found.append(Cell(rank, None if clipped else name, stars, None if clipped else count,
                                  (COLUMN_X[column], y), clipped))
        return PageCells(tuple(found), self.selected)


def distinct_rows(count):
    """Rows no two of which look alike."""
    return [[(row % 4, f"食材{row}-{column}", 1 + column % 3, row + column + 1) for column in range(4)]
            for row in range(count)]


def walk(vision):
    pages = CookingMacros(vision).inventory_pages()  # type: ignore[arg-type]
    return pages, list(pages)


class MacroTest(unittest.TestCase):
    def test_walk_places_every_stack_once(self):
        vision = FakeList(distinct_rows(20))
        pages, readings = walk(vision)
        self.assertTrue(pages.complete)
        self.assertGreater(len(readings), 3)
        slots = {}
        for reading in readings:
            for c, slot in zip(reading.cells, reading.slots):
                slots.setdefault(slot, set()).add(c.name)
        self.assertEqual(sorted(slots), [(row, column) for row in range(20) for column in range(4)])
        self.assertTrue(all(names == {f"食材{row}-{column}"} for (row, column), names in slots.items()))

    def test_stacks_cut_by_the_list_edge_wait_for_the_next_page(self):
        vision = FakeList(distinct_rows(9))
        _, readings = walk(vision)
        self.assertTrue(all(not c.clipped for reading in readings[:-1] for c in reading.cells))
        self.assertEqual(readings[0].slots[-1], (5, 3))  # row 6 is cut on the first page

    def test_repeated_rows_are_placed_by_the_thumb(self):
        # Every row alike: the stacks fit any offset, only the thumb singles one out.
        rows = [[(2, "草鱼", 1, 3)] * 4 for _ in range(16)]
        pages, readings = walk(FakeList(rows))
        self.assertTrue(pages.complete)
        self.assertEqual(max(slot for r in readings for slot in r.slots), (15, 3))

    def test_a_page_that_cannot_be_placed_ends_the_walk_short(self):
        # The thumb says a far smaller move than the stacks allow: no offset satisfies both.
        vision = FakeList(distinct_rows(20), thumb_scale=0.5)
        pages, readings = walk(vision)
        self.assertFalse(pages.complete)
        self.assertIn("第 2 屏和上一屏对不上", pages.reason or "")
        self.assertEqual(len(readings), 1)

    def test_a_move_past_the_last_whole_row_ends_the_walk_short(self):
        # The only row both pages share is cut on both: nothing to place the page by.
        vision = FakeList(distinct_rows(20), step=ROW_PITCH * 6.2)
        pages, readings = walk(vision)
        self.assertFalse(pages.complete)
        self.assertEqual(len(readings), 1)

    def test_the_first_page_must_show_the_top_of_the_list(self):
        # The rewind stopped with the first row cut by the upper edge: that row may be missed.
        vision = FakeList(distinct_rows(20), stuck_at=20)
        pages, readings = walk(vision)
        self.assertFalse(pages.complete)
        self.assertIn("没有确认回到顶部", pages.reason or "")
        self.assertNotIn("食材0-0", {c.name for r in readings for c in r.cells})
        self.assertEqual(readings[0].slots[0], (0, 0))  # counted from the first row seen
        self.assertTrue(walk(FakeList(distinct_rows(20), stuck_at=5))[0].complete)  # still whole

    def test_a_list_without_a_scrollbar_needs_proof_of_its_end(self):
        pages, readings = walk(FakeList(distinct_rows(2), thumbless=True))
        self.assertTrue(pages.complete)
        self.assertEqual(len(readings[0].cells), 8)
        pages, readings = walk(FakeList(distinct_rows(2), thumbless=True, fits=False))
        self.assertFalse(pages.complete)
        self.assertIn("没有滚动条", pages.reason or "")
        self.assertEqual(len(readings[0].cells), 8)  # what was seen is still given

    def test_an_empty_list_needs_a_blank_screen(self):
        pages, readings = walk(FakeList([], thumbless=True))
        self.assertTrue(pages.complete)
        self.assertEqual(readings, [])
        pages, _ = walk(FakeList([], thumbless=True, fits=False))
        self.assertFalse(pages.complete)

    def test_a_stop_while_reading_gives_no_page_and_no_end(self):
        vision = FakeList(distinct_rows(20), stop_at_page=3)
        pages = CookingMacros(vision).inventory_pages()  # type: ignore[arg-type]
        readings = []
        with self.assertRaises(TaskStopped):
            for reading in pages:
                readings.append(reading)
        self.assertEqual(len(readings), 2)
        self.assertFalse(pages.complete)

    def test_enter_free_cooking_switches_from_the_recipe_list(self):
        vision = FakeList([], modes=["catalog"])
        CookingMacros(vision).enter_free_cooking()  # type: ignore[arg-type]
        self.assertEqual(vision.toggles, 1)

    def test_a_mode_switch_refused_as_stale_looks_again_without_waiting_for_it(self):
        vision = FakeList([], modes=["catalog"])
        vision.stale_toggles = 1
        CookingMacros(vision).enter_free_cooking()  # type: ignore[arg-type]
        self.assertEqual(vision.toggles, 1)
        self.assertEqual(vision.looks, 3)  # catalog, stale: look again, catalog, click, then free
        vision = FakeList([], modes=["catalog"])
        vision.stale_toggles = 3
        with self.assertRaises(MacroFailed) as failure:
            CookingMacros(vision).enter_free_cooking()  # type: ignore[arg-type]
        self.assertIn("过期", str(failure.exception))
        self.assertEqual(vision.toggles, 0)

    def test_unknown_screen_and_tray_items_stop_the_scan(self):
        with self.assertRaises(MacroFailed):
            CookingMacros(FakeList([], modes=[None])).enter_free_cooking()  # type: ignore[arg-type]
        with self.assertRaises(MacroFailed):
            walk(FakeList(distinct_rows(3), selected=1))
        with self.assertRaises(MacroFailed):
            walk(FakeList(distinct_rows(20), modes=["free", "catalog"]))

    def test_feature_collects_items_without_touching_the_record(self):
        rows = [[(0, "草鱼", 2, 3), (1, "小麦", 0, 5), (0, "草鱼", 1, 4), (0, None, 0, 2)]]
        vision = FakeList(rows, thumbless=True)
        shown = []
        scan = scan_inventory(CookingMacros(vision), lambda text, images=(): shown.append(text),  # type: ignore[arg-type]
                              MATERIALS, collected=lambda key: None)
        self.assertEqual(scan.items, {"41002": [4, 3, 0], "30001": [5]})
        self.assertEqual(scan.unresolved, [{"rank": 0, "stars": 0, "count": 2}])
        self.assertTrue(scan.complete)
        self.assertEqual(scan.warnings, ["1 格食材图标没认出，记为未知"])
        self.assertTrue(shown)
        self.assertTrue(scan.key == "default" or scan.key.startswith("CN:"))
        self.assertEqual(vision.candidates, MATERIALS.candidates())

    def test_feature_reports_a_partial_walk(self):
        vision = FakeList([[(0, "草鱼", 2, 3)]], thumbless=True, fits=False)
        scan = scan_inventory(CookingMacros(vision), lambda text, images=(): None,  # type: ignore[arg-type]
                              MATERIALS, collected=lambda key: None)
        self.assertFalse(scan.complete)
        self.assertEqual(scan.items, {"41002": [0, 3, 0]})
        self.assertTrue(scan.warnings[0].startswith("没有覆盖整个列表"))
        self.assertIsNone(write_refusal(scan))


class ExploreListLayoutTest(unittest.TestCase):
    """The 探索菜肴 page draws the list 70 px lower, its band ending 46 px lower and its track
    39 px lower (screenshots of 2026-12-20)."""

    @staticmethod
    def frame(rows, thumb):
        from maapetit.agent.next.l2.cooking_inventory import COLUMN_X, LIST_BACKGROUND, THUMB_COLOR
        from maapetit.agent.next.l2.cooking_ingredients import SWATCHES

        frame = np.full((720, 1280, 3), LIST_BACKGROUND, np.uint8)
        for y in rows:
            for x in COLUMN_X:
                cv2.circle(frame, (x, y), 29, tuple(int(v) for v in SWATCHES[0]), -1)
        frame[:, 700:] = (40, 60, 30)  # the scene right of the panel
        frame[thumb[0]:thumb[1] + 1, 383:388] = THUMB_COLOR
        return frame

    def test_rings_thumb_and_cut_edge_where_the_explore_page_draws_them(self):
        from maapetit.agent.next.l2.cooking_inventory import (
            EXPLORE_LIST, FREE_LIST, cell_centers, inventory_thumb, thumb_step)

        frame = self.frame([243, 313, 640], (209, 254))
        cells = cell_centers(frame, EXPLORE_LIST)
        self.assertEqual(sorted({center[1] for _, center, _ in cells}), [243, 313, 640])
        cut = frame.copy()
        cut[EXPLORE_LIST.view[1]:, :700] = (212, 234, 236)  # the band ends: the last row is cut there
        clipped = {center[1]: edge for _, center, edge in cell_centers(cut, EXPLORE_LIST)}
        self.assertEqual((clipped.get(243), clipped.get(313)), (None, None))
        self.assertEqual(clipped.get(640), "bottom")
        self.assertEqual(inventory_thumb(frame, EXPLORE_LIST), (209, 254))
        self.assertEqual((EXPLORE_LIST.track, EXPLORE_LIST.view), ((210, 655), (206, 657)))
        self.assertLess(thumb_step(45, EXPLORE_LIST), thumb_step(45, FREE_LIST))  # a shorter band a page

    def test_the_strip_arrow_below_the_sixth_category_scrolls_to_vegetables(self):
        """Run of 2026-12-20 11:44: 谷物 selected, 蔬菜类 under the strip's down arrow at 636."""
        from maapetit.agent.next.l2.cooking_inventory import EXPLORE_LIST, STRIP_STEP, strip_position

        panel = np.full((720, 1280, 3), (212, 234, 236), np.uint8)
        cv2.rectangle(panel, (39, 549), (87, 597), (30, 50, 80), -1)  # the selected 谷物 at 573
        cv2.rectangle(panel, (58, 630), (73, 642), (60, 200, 245), -1)  # the yellow down arrow
        self.assertEqual(EXPLORE_LIST.strip, (203, 636, 250))
        self.assertEqual(strip_position(panel, 5, 4, EXPLORE_LIST), (573 - STRIP_STEP, False))
        self.assertEqual(strip_position(panel, 5, 6, EXPLORE_LIST), (636, True))


    def test_a_strip_scrolled_past_the_selected_category_is_read_from_its_icons(self):
        """Run of 2026-12-20 16:21: the 探索菜肴 page of 番笋红宋汤 opened on 全部 with the strip
        scrolled one category down, so 水果类 to 其他 sat at 222, 286, ... 610, no arrows and no
        selected box in view; clicking where a strip at its top puts them (250 and down) missed
        蔬菜类 and 水果类."""
        from maapetit.agent.next.l2.cooking_inventory import EXPLORE_LIST, strip_icons, strip_position

        panel = np.full((720, 1280, 3), (212, 234, 236), np.uint8)
        centres = [222, 286, 349, 415, 480, 545, 610]
        for y in centres:
            cv2.circle(panel, (63, y), 16, (39, 65, 89), -1)  # the dark icons
        self.assertEqual(strip_icons(panel, EXPLORE_LIST), centres)
        # 全部 (0) is selected and out of view: the icons are 水果类 (1) to 其他 (7).
        self.assertEqual(strip_position(panel, 0, 6, EXPLORE_LIST), (545, False))  # 蔬菜类
        self.assertEqual(strip_position(panel, 0, 1, EXPLORE_LIST), (222, False))  # 水果类
        self.assertEqual(strip_position(panel, 0, 7, EXPLORE_LIST), (610, False))  # 其他
        # 其他 (7) selected and out of view: the strip is at its top, 全部 first.
        self.assertEqual(strip_position(panel, 7, 6, EXPLORE_LIST), (610, False))
        self.assertEqual(strip_position(panel, 7, 0, EXPLORE_LIST), (222, False))
        # Back to 全部 from 水果类 at the top: scroll the strip (drag) instead of guessing.
        self.assertEqual(strip_position(panel, 0, 0, EXPLORE_LIST), (203, True))

    def test_a_category_selected_at_the_edge_of_a_strip_without_arrows(self):
        """The 探索菜肴 page's strip has no arrows. 水果类 selected at 222: its box reaches above
        the strip's top (203) and is still read; the one at 222 can be clicked, and 全部, hidden
        above, is reached by dragging the strip. The same at the bottom for 其他."""
        from maapetit.agent.next.l2.cooking_inventory import EXPLORE_LIST, STRIP_STEP, strip_position

        panel = np.full((720, 1280, 3), (212, 234, 236), np.uint8)
        cv2.rectangle(panel, (39, 198), (87, 246), (30, 50, 80), -1)  # the selected 水果类 at 222
        self.assertEqual(strip_position(panel, 1, 2, EXPLORE_LIST), (222 + STRIP_STEP, False))
        self.assertEqual(strip_position(panel, 1, 0, EXPLORE_LIST), (203, True))
        panel = np.full((720, 1280, 3), (212, 234, 236), np.uint8)
        cv2.rectangle(panel, (39, 586), (87, 634), (30, 50, 80), -1)  # the selected 蔬菜类 at 610
        self.assertEqual(strip_position(panel, 6, 5, EXPLORE_LIST), (610 - STRIP_STEP, False))
        self.assertEqual(strip_position(panel, 6, 7, EXPLORE_LIST), (636, True))  # 其他 below: drag


class AlignmentTest(unittest.TestCase):
    @staticmethod
    def grid(*rows, top=171.0):
        cells = [Cell(rank, name, 1, 1, (COLUMN_X[column], round(top + row * ROW_PITCH)))
                 for row, names in enumerate(rows) for column, (rank, name) in enumerate(names)]
        grid = PageGrid.of(cells)
        assert grid is not None
        return grid

    def test_repeated_rows_allow_several_offsets(self):
        # 006: X A B A before, A B A Y after. Rows 1 and 3 both fit; the thumb must choose.
        x, a, b, y = ([(0, n)] * 4 for n in ("X", "A", "B", "Y"))
        before, after = self.grid(x, a, b, a), self.grid(a, b, a, y)
        self.assertEqual(row_offsets(before, after), [1, 3])
        self.assertIsNone(place(before, after, 2 * ROW_PITCH, ShiftEstimate([1.0, 1.0])))  # between the two
        self.assertEqual(place(before, after, 3 * ROW_PITCH, ShiftEstimate([1.0])), 3)
        self.assertEqual(place(before, after, ROW_PITCH, ShiftEstimate([1.0])), 1)

    def test_a_missed_star_or_name_still_agrees_but_two_readings_do_not(self):
        before = self.grid([(1, "草鱼"), (1, None)])
        after = self.grid([(1, None), (1, "鲫鱼")])
        self.assertEqual(row_offsets(before, after), [0])
        self.assertEqual(row_offsets(before, self.grid([(1, "鲫鱼"), (1, None)])), [])

    def test_calibration_narrows_the_window_to_half_a_row(self):
        estimate = ShiftEstimate()
        low, high = estimate.window(300)
        self.assertGreater(high - low, ROW_PITCH)
        estimate.learn(300, 330)
        low, high = estimate.window(300)
        self.assertAlmostEqual(high - low, ROW_PITCH)
        self.assertAlmostEqual((low + high) / 2, 330)


class FakeOps:
    """A scripted L1: frames to observe, texts to read, and what each input returns.

    ``results`` maps an input name to the ``Sent`` state of its ``Command`` (``Sent.SENT`` by
    default), or to a list of states used in turn; ``stop_after`` names an input after which
    a stop arrives, as when the user stops during the input's wait."""

    stopped = False

    def __init__(self, frames, texts=(), *, results=None, stop_after=None, stop_on_wait=False, scales=(1.0, 1.0)):
        self.frames = list(frames)
        self.texts = list(texts)
        self.results = dict(results or {})
        self.stop_after = stop_after
        self.stop_on_wait = stop_on_wait
        self.scales = scales
        self.sent = []
        self.refused = []
        self.bases = []
        self.logs = []
        self.rois = []

    def _send(self, name, *details, basis=None):
        state = self.results.get(name, Sent.SENT)
        if isinstance(state, list):
            state = state.pop(0) if len(state) > 1 else state[0]
        command = state if isinstance(state, Command) else Command(state)
        self.bases.append(basis)
        if command.stale:
            self.refused.append(name)  # L1 sends nothing aimed from a stale picture
            return command
        self.sent.append((name, *details))
        if name == self.stop_after:
            self.stopped = True
        return command

    def observe(self):
        frame = self.frames.pop(0) if len(self.frames) > 1 else self.frames[0]
        return Observation(frame, self.scales)

    def read(self, image, roi, **kwargs):
        self.rois.append(roi)
        return [TextHit(self.texts.pop(0), 0.99)] if self.texts else []

    def native_wheel(self, x, y, *, delta, basis=None):
        return self._send("native_wheel", delta, basis=basis)

    def wheel(self, x, y, *, dy, ticks, basis=None):
        return self._send("wheel", dy, ticks, basis=basis)

    def drag(self, start, end, *, duration_ms, end_hold_ms=0, basis=None):
        return self._send("drag", start, end, basis=basis)

    def click(self, x, y, *, post_delay=0.45, basis=None):
        return self._send("click", x, y, basis=basis)

    def native_click(self, x, y, *, basis=None):
        return self._send("native_click", x, y, basis=basis)

    def wait(self, seconds):
        if self.stop_on_wait:
            self.stopped = True

    def log(self, text):
        self.logs.append(text)


def list_frame(thumb):
    frame = np.full((720, 1280, 3), (230, 240, 245), np.uint8)
    frame[140:617, TRACK_X] = (204, 225, 228)
    if thumb:
        frame[thumb[0]:thumb[1] + 1, TRACK_X] = (184, 207, 212)
    return frame


def short_list(rows, *, columns=4, track=False, dx=0):
    """A free-cooking panel with ``rows`` full rows of stacks and no scroll thumb; the cells it shows.
    ``dx`` moves every stack right, as a recording can be a pixel or two off the measured grid."""
    frame = np.full((720, 1280, 3), LIST_BACKGROUND, np.uint8)
    if track:
        frame[140:617, TRACK_X] = (204, 225, 228)
    cells = []
    for row in range(rows):
        for column in range(columns if row == rows - 1 else 4):
            center = (COLUMN_X[column] + dx, round(171 + row * ROW_PITCH))
            cv2.circle(frame, center, RING_RADIUS, SWATCHES[1], -1)
            cells.append(Cell(1, "小麦", 0, 2, center))
    return frame, cells


class VisionTest(unittest.TestCase):
    def test_cell_centers_flag_a_ring_cut_by_the_lower_edge(self):
        frame = list_frame(None)
        for y in (300, 600):
            cv2.circle(frame, (136, y), 28, SWATCHES[1], -1)
        frame[612:658, 79:377] = (230, 240, 245)
        found = {center[1] // 10: clipped for _, center, clipped in cell_centers(frame)}
        self.assertEqual(found.pop(30), None)
        self.assertEqual(list(found.values()), ["bottom"])

    def test_rank_matcher_names_an_outlined_icon_and_refuses_a_tie(self):
        icons = np.zeros((3, 64, 64, 4), np.uint8)
        cv2.circle(icons[0], (32, 32), 22, (40, 60, 220, 255), -1)  # red disc
        cv2.rectangle(icons[1], (12, 16), (52, 48), (200, 120, 40, 255), -1)  # blue block
        cv2.fillPoly(icons[2], [np.array([(32, 8), (56, 54), (8, 54)])], (60, 180, 60, 255))  # green triangle
        names = ["红点", "蓝块", "绿角"]
        panel = np.full((720, 1280, 3), (230, 240, 245), np.uint8)
        cv2.circle(panel, (204, 300), 29, SWATCHES[0], -1)
        # The cooking list draws the icon with a dark outline the atlas lacks.
        icon = cv2.resize(icons[1], (58, 58), interpolation=cv2.INTER_AREA)
        alpha = icon[..., 3:] / 255
        outline = cv2.dilate((alpha[..., 0] > .5).astype(np.uint8), np.ones((5, 5), np.uint8))
        area = panel[271:329, 175:233]
        area[outline > 0] = (50, 70, 85)
        area[:] = (icon[..., :3] * alpha + area * (1 - alpha)).astype(np.uint8)
        matcher = RankMatcher(names, icons, {0: frozenset(names)})
        self.assertEqual(matcher.identify(panel, (204, 300), 0), "蓝块")
        self.assertIsNone(matcher.identify(panel, (204, 300), 1))  # no candidates of that rank
        twins = np.stack([icons[1], icons[1], icons[0]])
        self.assertIsNone(RankMatcher(names, twins, {0: frozenset(names)}).identify(panel, (204, 300), 0))

    def test_overlay_thumbnails_keep_the_latest_pictures(self):
        pictures = [np.full((80, 80, 3), i, np.uint8) for i in range(MAX_PICTURES + 2)]
        thumbs = _thumbnails(pictures, 45)
        self.assertEqual(len(thumbs), MAX_PICTURES)
        self.assertEqual(thumbs[0].shape, (45, 45, 4))
        self.assertEqual(int(thumbs[-1][0, 0, 0]), MAX_PICTURES + 1)

    def test_an_overlay_that_cannot_draw_is_hidden_and_logged_once(self):
        class Broken:
            hidden = 0

            def show(self, hwnd, text, images):
                raise RuntimeError("无法提交进度窗口画面。")

            def hide(self):
                self.hidden += 1

        logs = []
        overlay = Broken()
        show = guarded(SimpleNamespace(log=logs.append), overlay, 1, service=lambda: None, foreground=lambda hwnd: True)
        show("第 1 屏")
        show("第 2 屏")
        self.assertEqual(overlay.hidden, 2)
        self.assertEqual(len(logs), 1)
        self.assertIn("任务照常进行", logs[0])

    def test_a_stop_is_never_taken_for_a_drawing_failure(self):
        def stopped(hwnd):
            raise TaskStopped("任务已停止")  # a ValueError, like many drawing failures

        show = guarded(SimpleNamespace(log=print), SimpleNamespace(hide=lambda: None), 1,
                       service=lambda: None, foreground=stopped)
        with self.assertRaises(TaskStopped):
            show("第 1 屏")

    def test_thumb(self):
        self.assertEqual(inventory_thumb(list_frame((200, 255))), (200, 255))
        self.assertIsNone(inventory_thumb(list_frame(None)))

    def test_scroll_advances_only_after_the_thumb_moves(self):
        ops = FakeOps([list_frame((140, 195))])
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        with self.assertRaises(DetectionFailed):
            vision.scroll(Observation(list_frame((140, 195))))  # never moves
        ops = FakeOps([list_frame((175, 230))])
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        moved = vision.scroll(Observation(list_frame((140, 195))))
        self.assertIsNotNone(moved)
        self.assertEqual([call[0] for call in ops.sent], ["drag"])  # the scrollbar goes first
        self.assertIsNone(vision.scroll(Observation(list_frame((560, 615)))))  # already at the end

    def test_a_stop_is_never_read_as_the_end_of_the_list(self):
        from maapetit.agent.task_control import TaskStopped

        ops = FakeOps([list_frame((175, 230))])
        ops.stopped = True
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        with self.assertRaises(TaskStopped):
            vision.scroll(Observation(list_frame((140, 195))))

    def test_scroll_keeps_the_method_that_worked(self):
        still = list_frame((140, 195))
        # The drag does nothing (two looks), the wheel moves the list.
        ops = FakeOps([still, still, list_frame((175, 230))])
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        self.assertIsNotNone(vision.scroll(Observation(still)))
        self.assertEqual([call[0] for call in ops.sent], ["drag", "wheel"])
        ops.sent.clear()
        ops.frames = [list_frame((210, 265))]
        self.assertIsNotNone(vision.scroll(Observation(list_frame((175, 230)))))
        self.assertEqual([call[0] for call in ops.sent], ["wheel"])  # no second try of the drag

    def test_an_uncertain_scroll_is_checked_before_another_method(self):
        # 004: a wheel can fail after some ticks took effect. The thumb moved: take the page.
        ops = FakeOps([list_frame((175, 230))], results={"drag": Sent.UNCERTAIN})
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        self.assertIsNotNone(vision.scroll(Observation(list_frame((140, 195)))))
        self.assertEqual([call[0] for call in ops.sent], ["drag"])

    def test_an_uncertain_scroll_that_left_the_list_still_tries_the_next_method(self):
        still = list_frame((140, 195))
        ops = FakeOps([still, still, list_frame((175, 230))], results={"drag": Sent.UNCERTAIN})
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        self.assertIsNotNone(vision.scroll(Observation(still)))
        self.assertEqual([call[0] for call in ops.sent], ["drag", "wheel"])
        self.assertIn("输入没有确认发出", ops.logs[0])

    def test_a_scroll_that_was_not_sent_goes_straight_to_the_next_method(self):
        ops = FakeOps([list_frame((175, 230))], results={"drag": Sent.NOT_SENT})
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        self.assertIsNotNone(vision.scroll(Observation(list_frame((140, 195)))))
        self.assertEqual([call[0] for call in ops.sent], ["drag", "wheel"])
        self.assertIn("没有发出", ops.logs[0])

    def test_a_short_thumb_is_dragged_no_further_than_one_screen_minus_a_row(self):
        # A long list has a short thumb: each thumb pixel moves about 40 px of content.
        class Following(FakeOps):
            def drag(self, start, end, *, duration_ms, end_hold_ms=0, basis=None):
                top, bottom = self.thumb
                moved = end[1] - start[1]
                self.frames = [list_frame((top + moved, bottom + moved))]
                return super().drag(start, end, duration_ms=duration_ms, end_hold_ms=end_hold_ms, basis=basis)

        for length in (12, 13, 14, 15, 63):
            with self.subTest(length=length):
                ops = Following([list_frame(None)])
                ops.thumb = (300, 300 + length - 1)
                vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
                self.assertIsNotNone(vision.scroll(Observation(list_frame(ops.thumb))))
                (_, start, end), = ops.sent
                self.assertLessEqual((end[1] - start[1] + 1) * SCROLL_VIEW / length, MAX_PAGE_SHIFT)

    def test_an_uncertain_foreground_click_on_a_category_is_retried_only_if_nothing_changed(self):
        frame = list_frame((140, 195))
        # (header reads, foreground click result, inputs expected)
        cases = (
            (["水果类"] * 4 + ["全部"], Sent.UNCERTAIN, ["click", "native_click", "click"]),
            (["水果类"] * 3 + ["全部"] * 2, Sent.UNCERTAIN, ["click", "native_click"]),
            (["水果类"] * 3 + ["全部"], Sent.NOT_SENT, ["click", "native_click", "click"]),
            (["水果类"] * 3 + ["全部"], Sent.SENT, ["click", "native_click"]),
        )
        for texts, state, expected in cases:
            with self.subTest(state=state, texts=texts):
                ops = FakeOps([frame], texts=texts, results={"native_click": state})
                vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
                vision.select_category(0, "全部")
                self.assertEqual([call[0] for call in ops.sent], expected)

    def test_a_stop_during_a_scroll_sends_nothing_more(self):
        ops = FakeOps([list_frame((140, 195))], results={"drag": Sent.UNCERTAIN}, stop_after="drag")
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        with self.assertRaises(TaskStopped):
            vision.scroll(Observation(list_frame((140, 195))))
        self.assertEqual([call[0] for call in ops.sent], ["drag"])

    def test_a_stale_category_click_looks_again_before_clicking(self):
        frame = list_frame((140, 195))
        ops = FakeOps([frame], texts=["水果类", "水果类", "全部"], results={"click": [STALE, Sent.SENT]})
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        vision.select_category(0, "全部")
        self.assertEqual(([call[0] for call in ops.sent], ops.refused), (["click"], ["click"]))
        first, second = ops.bases
        self.assertIsNotNone(first)
        self.assertIsNot(first, second)  # aimed again from the fresh picture, its header read again

    def test_a_stale_scroll_aims_again_from_a_fresh_picture(self):
        start = Observation(list_frame((140, 195)))
        ops = FakeOps([list_frame((140, 195)), list_frame((175, 230))], results={"drag": [STALE, Sent.SENT]})
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        self.assertIsNotNone(vision.scroll(start))
        self.assertEqual(([call[0] for call in ops.sent], ops.refused), (["drag"], ["drag"]))
        self.assertIs(ops.bases[0], start)
        self.assertIsNot(ops.bases[1], start)

    def test_a_second_way_to_scroll_is_aimed_from_the_picture_that_showed_the_first_did_nothing(self):
        start = Observation(list_frame((140, 195)))
        ops = FakeOps([list_frame((140, 195)), list_frame((140, 195)), list_frame((175, 230))])
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        self.assertIsNotNone(vision.scroll(start))
        self.assertEqual([call[0] for call in ops.sent], ["drag", "wheel"])
        self.assertIs(ops.bases[0], start)
        self.assertIsNot(ops.bases[1], start)

    def test_pictures_that_keep_going_stale_fail_the_scroll_without_sending(self):
        ops = FakeOps([list_frame((140, 195))], results={"drag": STALE})
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        with self.assertRaises(DetectionFailed):
            vision.scroll(Observation(list_frame((140, 195))))
        self.assertEqual((ops.sent, len(ops.refused)), ([], 1 + STALE_LOOKS))

    def test_a_stop_after_a_category_click_clicks_no_more(self):
        frame = list_frame((140, 195))
        ops = FakeOps([frame], texts=["水果类", "水果类"], stop_on_wait=True)
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        with self.assertRaises(TaskStopped):
            vision.select_category(0, "全部")
        self.assertEqual([call[0] for call in ops.sent], ["click"])

    def test_a_page_moves_less_than_one_screen_minus_a_row(self):
        thumb = (140, 195)
        length = thumb[1] - thumb[0] + 1
        ops = FakeOps([list_frame((175, 230))])
        vision = CookingInventoryVision(ops, pictures=None)  # type: ignore[arg-type]
        vision.scroll(Observation(list_frame(thumb)))
        (_, start, end), = ops.sent
        planned = CookingInventoryVision.content_shift((start[1], start[1] + length - 1), (end[1], end[1] + length - 1))
        self.assertLess(abs(planned - PAGE_SHIFT), SCROLL_VIEW / length)
        self.assertLess(PAGE_SHIFT + ROW_PITCH / 2, MAX_PAGE_SHIFT + 1)
        # A move that leaves no row whole on both pages is refused.
        too_far = round(MAX_PAGE_SHIFT * length / SCROLL_VIEW) + 3
        ops = FakeOps([list_frame((140 + too_far, 195 + too_far))])
        with self.assertRaises(DetectionFailed):
            CookingInventoryVision(ops, pictures=None).scroll(Observation(list_frame(thumb)))  # type: ignore[arg-type]

    def test_a_short_list_ends_only_with_blank_space_below(self):
        vision = CookingInventoryVision(FakeOps([np.zeros((720, 1280, 3), np.uint8)]), pictures=None)  # type: ignore[arg-type]
        frame, cells = short_list(2, columns=3)
        self.assertTrue(vision.fits_one_screen(Observation(frame), cells))
        self.assertTrue(vision.fits_one_screen(Observation(short_list(0)[0]), []))  # an empty list, all blank
        frame, cells = short_list(2, track=True)
        self.assertFalse(vision.fits_one_screen(Observation(frame), cells))  # a track: not a short list
        frame, cells = short_list(6)
        self.assertFalse(vision.fits_one_screen(Observation(frame), cells))  # no room for a blank row below
        frame, cells = short_list(2)
        cv2.circle(frame, (COLUMN_X[1], round(171 + 2 * ROW_PITCH)), RING_RADIUS, SWATCHES[0], -1)
        self.assertFalse(vision.fits_one_screen(Observation(frame), cells))  # a stack the rings missed
        frame, cells = short_list(2, columns=2)
        cv2.circle(frame, (COLUMN_X[2], round(171 + ROW_PITCH)), RING_RADIUS, SWATCHES[0], -1)
        self.assertFalse(vision.fits_one_screen(Observation(frame), cells))  # one right of the last stack
        clipped = [*cells[:-1], Cell(1, "小麦", 0, 2, cells[-1].center, "bottom")]
        self.assertFalse(vision.fits_one_screen(Observation(short_list(2, columns=2)[0]), clipped))

    def test_a_short_list_whose_last_row_is_full_fits_even_a_little_off_the_grid(self):
        vision = CookingInventoryVision(FakeOps([np.zeros((720, 1280, 3), np.uint8)]), pictures=None)  # type: ignore[arg-type]
        for dx in (0, 2, 4):
            with self.subTest(dx=dx):
                frame, cells = short_list(2, dx=dx)
                self.assertTrue(vision.fits_one_screen(Observation(frame), cells))

    def test_the_grid_places_recorded_rows(self):
        cells = [Cell(2, None, 1, 1, (x, y), None) for y in (171, 241, 310, 380, 449, 519) for x in COLUMN_X]
        grid = PageGrid.of(cells)
        assert grid is not None
        self.assertEqual(sorted(grid.whole), list(range(6)))
        self.assertTrue(all(sorted(row) == [0, 1, 2, 3] for row in grid.whole.values()))
        self.assertIsNone(PageGrid.of([Cell(2, None, 1, 1, (136, 589), "bottom")]))
        off = PageGrid.of([*cells, Cell(2, None, 1, 1, (170, 171), None)])
        assert off is not None
        self.assertEqual(off.off_grid, 1)

    def test_mode_reads_the_bottom_left_button(self):
        frame = np.zeros((720, 1280, 3), np.uint8)
        self.assertEqual(CookingInventoryVision(FakeOps([frame], ["退出自由烹饪"]), None).mode(Observation(frame)), "free")  # type: ignore[arg-type]
        self.assertEqual(CookingInventoryVision(FakeOps([frame], ["切换至自由烹饪"]), None).mode(Observation(frame)), "catalog")  # type: ignore[arg-type]

    def test_mode_reads_the_top_right_label_where_an_ultrawide_screen_puts_it(self):
        frame = np.zeros((720, 1280, 3), np.uint8)
        scale = 0.762  # 21:9: the HUD keeps its distance to the right edge
        ops = FakeOps([frame], ["", "烹饪能力"])
        vision = CookingInventoryVision(ops, None)  # type: ignore[arg-type]
        self.assertEqual(vision.mode(Observation(frame, (scale, 1.0))), "catalog")
        x, y, w, h = CATALOG_ROI
        self.assertEqual(ops.rois[1], (hud_x(x, scale), y, round(w * scale), h))
        self.assertGreater(ops.rois[1][0] + ops.rois[1][2], 1150)

    def test_backup_ocr_takes_only_counts_a_stack_can_show(self):
        panel = np.full((720, 1280, 3), LIST_BACKGROUND, np.uint8)
        center = (COLUMN_X[1], 241)
        cv2.circle(panel, center, RING_RADIUS, SWATCHES[0], -1)
        x, y = center
        panel[y - CROP:y + CROP, x - CROP:x + CROP] = count_crop("7")  # ink where the count goes
        for read, expected in (("7", 7), ("46", 46), ("1", None), ("0", None), ("05", None), ("120", None)):
            with self.subTest(read=read):
                vision = CookingInventoryVision(FakeOps([panel], [read] * 3), pictures=None)  # type: ignore[arg-type]
                self.assertEqual(vision.count_at(panel, center, 1.0), expected)


@unittest.skipUnless(os.environ.get("MAAPETIT_TEST_FRAMES"), "needs recorded free-cooking frames (UID masked)")
class ReplayTest(unittest.TestCase):
    """Run with MAAPETIT_TEST_FRAMES pointing at 1280x720 PNGs of the 全部 list."""

    def test_recorded_pages_name_most_cells(self):
        import cv2

        from maapetit.agent.next.l2.cooking_resources import ingredient_pictures

        atlas = ingredient_pictures().atlas
        vision = CookingInventoryVision(FakeOps([np.zeros((720, 1280, 3), np.uint8)]), atlas)  # type: ignore[arg-type]
        total = named = 0
        for path in sorted(Path(os.environ["MAAPETIT_TEST_FRAMES"]).glob("*.png")):
            cells = vision.cells(Observation(cv2.imread(str(path)))).cells
            total += len(cells)
            named += sum(c.name is not None for c in cells)
        self.assertGreater(total, 0)
        self.assertGreaterEqual(named / total, 0.9)


if __name__ == "__main__":
    unittest.main()
