"""Cooking picker readings refresh individual levels without replacing the scan."""

from maapetit.agent import cuisine_record as record


def test_unseen_levels_remain_unknown_until_read(tmp_path, monkeypatch):
    monkeypatch.setattr(record, "_now", lambda: "2026-12-21T00:00:00Z")
    record.merge_inventory_levels("default", {"41002": {2: 8}, "30161": {0: 0}}, root=tmp_path)
    inventory = record.read_record("default", root=tmp_path)["inventory"]
    assert inventory["coverage"] == "partial"
    assert {(u["material"], u["stars"]) for u in inventory["unresolved"]} == {("41002", 1), ("41002", 3)}
    monkeypatch.setattr(record, "_now", lambda: "2026-12-22T00:00:00Z")
    record.merge_inventory_levels("default", {"41002": {1: 0}}, root=tmp_path)
    inventory = record.read_record("default", root=tmp_path)["inventory"]
    assert inventory["updated_at"] == "2026-12-22T00:00:00Z"
    assert [u["stars"] for u in inventory["unresolved"]] == [3]
    record.merge_inventory_levels("default", {"41002": {3: 2}}, root=tmp_path)
    inventory = record.read_record("default", root=tmp_path)["inventory"]
    assert "unresolved" not in inventory
    assert inventory["items"] == {"41002": [0, 8, 2], "30161": [0]}


def test_picker_preserves_other_levels_and_unrelated_unknowns(tmp_path):
    pending = [{"material": key, "rank": 0, "stars": 1, "count": None} for key in ("41002", "41019")]
    record.replace_inventory("default", {"41002": [0, 10, 8]}, unresolved=pending, root=tmp_path)
    record.merge_inventory_levels("default", {"41002": {1: 7}}, root=tmp_path)
    inventory = record.read_record("default", root=tmp_path)["inventory"]
    assert inventory["unresolved"] == pending[1:]
    assert inventory["items"]["41002"] == [7, 10, 8]
