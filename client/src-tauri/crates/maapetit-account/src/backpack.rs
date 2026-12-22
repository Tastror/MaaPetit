//! One account's backpack: what every scan counted and what the client edits by hand.
//!
//! Stored in `config/backpack/CN/<uid>.json`, or `config/backpack/default.json` before any
//! game account is known, with one section per kind of item. An item belongs to one section
//! only, whichever scan saw it, so it has one count. The agent (`backpack_record.py`) reads
//! and writes the same file; writers hold the cooking record's lock.
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use maapetit_storage::{read_json, write_atomic};

const SCHEMA_VERSION: u64 = 1;
/// Cooking ingredients, with a count per star level. Read and written through `cuisine`.
pub(crate) const INGREDIENTS: &str = "ingredients";

pub(crate) fn backpack_dir(root: &Path) -> PathBuf {
    root.join("config/backpack")
}

pub(crate) fn backpack_path(root: &Path, key: &str) -> PathBuf {
    match key.strip_prefix("CN:") {
        Some(uid) => backpack_dir(root).join("CN").join(format!("{uid}.json")),
        None => backpack_dir(root).join("default.json"),
    }
}

pub(crate) struct Backpack {
    /// A section that is missing was never recorded.
    pub sections: Map<String, Value>,
    pub updated_at: Option<String>,
}

/// Read a backpack, refusing (rather than silently replacing) a file in an unknown format.
pub(crate) fn read_backpack(root: &Path, key: &str) -> Result<Backpack, String> {
    let Some(value) = read_json(&backpack_path(root, key))? else {
        return Ok(Backpack {
            sections: Map::new(),
            updated_at: None,
        });
    };
    let sections = value
        .get("sections")
        .and_then(Value::as_object)
        .filter(|_| value.get("schema_version").and_then(Value::as_u64) == Some(SCHEMA_VERSION))
        .ok_or("背包记录格式无效。")?;
    Ok(Backpack {
        sections: sections.clone(),
        updated_at: value["updated_at"].as_str().map(str::to_string),
    })
}

/// Replace one section and keep the others as they are. The caller holds the store lock.
pub(crate) fn write_section(
    root: &Path,
    key: &str,
    name: &str,
    section: &Value,
    stamp: &str,
) -> Result<(), String> {
    let mut sections = read_backpack(root, key)?.sections;
    sections.insert(name.to_string(), section.clone());
    let path = backpack_path(root, key);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|_| "无法创建背包记录目录。")?;
    }
    let bytes = serde_json::to_vec_pretty(
        &json!({ "schema_version": SCHEMA_VERSION, "sections": sections, "updated_at": stamp }),
    )
    .map_err(|_| "背包记录编码失败。")?;
    write_atomic(&path, bytes).map_err(|_| "无法保存背包记录。".to_string())
}
