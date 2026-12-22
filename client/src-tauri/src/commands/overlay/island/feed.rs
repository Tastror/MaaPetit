//! One outstanding read per business host. The popup never waits for disk.
use super::super::fishing::FishingOverlayOptions;
use chrono::Utc;
use maapetit_island::data::{self, Selection};
use serde_json::Value;
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver},
        Arc,
    },
    time::{Duration, Instant},
};

pub(crate) static REVISION: AtomicU64 = AtomicU64::new(0);

fn read(scene: &str, run: Option<&str>) -> Result<Value, String> {
    let day = data::game_day(Utc::now());
    if scene == "beachcombing" {
        let keys = maapetit_account::island_harvest_keys()?;
        let single = keys.len() == 1;
        for key in keys {
            let Ok(doc) = maapetit_account::build_harvest_stats_readonly(&key) else {
                continue;
            };
            let Some(id) = run else {
                return Ok(doc);
            };
            if data::owned(&doc["stats"]["kinds"]["shore"]["days"][&day], id)
                .is_some_and(|row| single || row["meta"]["maa_run_id"] == id)
            {
                return Ok(doc);
            }
        }
        return if run.is_some() {
            Ok(Value::Null)
        } else {
            Err("harvest ledger unavailable".into())
        };
    }
    let keys = maapetit_account::island_fishing_keys()?;
    // Only a single ledger can safely supply an untagged legacy session.
    let single = keys.len() == 1;
    for key in keys {
        let Ok(doc) = maapetit_account::build_fishing_stats_readonly(&key) else {
            continue;
        };
        let Some(id) = run else {
            return Ok(doc);
        };
        if data::owned(&doc["stats"]["days"][&day], id)
            .is_some_and(|row| single || row["meta"]["maa_run_id"] == id)
        {
            return Ok(doc);
        }
    }
    if run.is_some() {
        Ok(Value::Null)
    } else {
        Err("ledger unavailable".into())
    }
}
struct ResultFrame {
    epoch: u64,
    ledger: Arc<Value>,
    frame: Option<Value>,
    selection: Selection,
}
#[derive(Default)]
pub(in crate::commands::overlay) struct Feed {
    epoch: u64,
    scene: String,
    run: Option<String>,
    active: bool,
    config: Option<Arc<Value>>,
    selection: Option<Selection>,
    last_read: Option<Instant>,
    hour: i64,
    revision: u64,
    ledger: Option<Arc<Value>>,
    frame: Option<Value>,
    pending: Option<Receiver<ResultFrame>>,
    telemetry: Option<Value>,
    sequence: u64,
    retry: Option<Instant>,
}
impl Feed {
    pub fn pending(&self) -> bool {
        self.pending.is_some()
    }
    pub fn clear(&mut self) {
        if self.config.is_some() {
            *self = Self {
                epoch: self.epoch.wrapping_add(1),
                pending: self.pending.take(),
                ..Default::default()
            };
        }
    }
    pub fn telemetry(&self) -> Option<&Value> {
        self.telemetry.as_ref()
    }
    pub fn update(
        &mut self,
        o: &FishingOverlayOptions,
        sel: Selection,
        config: &Value,
        config_changed: bool,
    ) -> Option<&Value> {
        let now = Instant::now();
        let scene = config["scene"].as_str().unwrap_or("fish");
        let run = o
            .fishing_run_id
            .as_deref()
            .or_else(|| {
                (!o.fishing_active && self.scene == scene)
                    .then_some(self.run.as_deref())
                    .flatten()
            });
        let changed = self.scene != scene
            || self.run.as_deref() != run
            || self.active != o.fishing_active
            || self.config.is_none();
        if changed {
            let settle = self.scene == scene && self.active && !o.fishing_active;
            let owner = run.map(str::to_owned);
            // Keep the previous rendered frame across idle <-> active run transitions
            // so starting a task does not tear down the visible native popup while
            // the async ledger read catches up.
            let retained = if self.scene == scene {
                self.frame.take()
            } else {
                None
            };
            self.clear();
            self.scene = scene.to_owned();
            self.frame = retained;
            self.run = owner;
            self.active = o.fishing_active;
            self.sequence = super::super::debug::latest_island_state(None).0;
            if settle {
                self.retry = Some(now + Duration::from_millis(750))
            }
        }
        if changed || (config_changed && self.config.as_deref() != Some(config)) {
            self.epoch = self.epoch.wrapping_add(1);
            self.config = Some(Arc::new(config.clone()));
            self.selection = None;
        }
        let (seq, packet) = super::super::debug::latest_island_state(Some(self.sequence));
        if seq != self.sequence {
            self.sequence = seq;
            if self.active {
                self.telemetry = packet;
            } else {
                self.telemetry = None;
            }
        } else if !self.active {
            self.telemetry = None;
        }
        if let Some(rx) = self.pending.as_ref() {
            match rx.try_recv() {
                Ok(r) => {
                    self.pending = None;
                    if r.epoch == self.epoch {
                        self.ledger = Some(r.ledger);
                        self.selection = Some(r.selection);
                        if sel == r.selection {
                            if r.frame.is_some() {
                                self.frame = r.frame
                            }
                        } else {
                            self.selection = None
                        }
                    }
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    self.pending = None;
                    self.last_read = None;
                }
                Err(mpsc::TryRecvError::Empty) => return self.frame.as_ref(),
            }
        }
        let revision = REVISION.load(Ordering::Acquire);
        let retry = self.retry.is_some_and(|t| t <= now);
        let hour = Utc::now().timestamp().div_euclid(3600);
        let refresh = hour != self.hour
            || retry
            || revision != self.revision
            || self.last_read.is_none_or(|at| {
                at.elapsed() >= Duration::from_secs(if self.active { 2 } else { 5 })
            });
        if refresh || self.selection != Some(sel) {
            let same = hour == self.hour && self.selection == Some(sel) && self.frame.is_some();
            let prev = self.ledger.clone();
            let scene = self.scene.clone();
            let run = self.run.clone();
            let active = self.active;
            let c = self.config.clone()?;
            let epoch = self.epoch;
            let (tx, rx) = mpsc::sync_channel(1);

            tauri::async_runtime::spawn_blocking(move || {
                let doc = if refresh {
                    read(&scene, run.as_deref()).map(Arc::new).ok()
                } else {
                    None
                };
                let unchanged = same && doc.as_ref().is_none_or(|d| Some(d) == prev.as_ref());
                let ledger = doc.or(prev).unwrap_or_default();
                let frame = (!unchanged).then(|| {
                    if scene == "beachcombing" {
                        data::project_beachcombing(&ledger, &c, sel, run.as_deref(), active, Utc::now())
                    } else {
                        data::project(&ledger, &c, sel, run.as_deref(), active, Utc::now())
                    }
                });
                let _ = tx.send(ResultFrame {
                    epoch,
                    ledger,
                    frame,
                    selection: sel,
                });
            });
            self.pending = Some(rx);
            if refresh {
                self.hour = hour;
                self.revision = revision;
                self.last_read = Some(now);
                if retry {
                    self.retry = None
                }
            }
        }
        self.frame.as_ref()
    }
}
