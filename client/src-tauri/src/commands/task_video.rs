//! Record the controller cache for a run without posting extra capture requests.
//! Only this worker writes to the encoder. Never wait on a child in the task callback.
use maapetit_maa::MaaState;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    env, fs,
    io::{self, BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
pub struct VideoSettings {
    // Keep late window-close events from switching off a newly opened preview.
    #[serde(skip)]
    preview_id: u64,
    preview: bool,
    record: bool,
    clips: u32,
    minutes: u32,
}

impl Default for VideoSettings {
    fn default() -> Self {
        Self {
            preview_id: 0,
            preview: false,
            record: false,
            clips: 5,
            minutes: 5,
        }
    }
}

#[derive(Deserialize)]
pub struct VideoChange {
    preview: Option<bool>,
    record: Option<bool>,
    clips: Option<u32>,
    minutes: Option<u32>,
}

impl VideoSettings {
    fn update(self, change: VideoChange) -> Self {
        Self {
            preview_id: self.preview_id + u64::from(!self.preview && change.preview == Some(true)),
            preview: change.preview.unwrap_or(self.preview),
            record: change.record.unwrap_or(self.record),
            clips: change.clips.unwrap_or(self.clips).clamp(1, 20),
            minutes: change.minutes.unwrap_or(self.minutes).clamp(1, 30),
        }
    }
}

fn save_settings(settings: VideoSettings) -> Result<(), String> {
    let dir = super::recording_files::ensure_directory(&root()?).map_err(|err| err.to_string())?;
    let path = dir.join("settings.json");
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec(&settings).map_err(|err| err.to_string())?;
    fs::write(&tmp, data).map_err(|err| err.to_string())?;
    fs::rename(tmp, path).map_err(|err| err.to_string())
}

fn root() -> Result<PathBuf, String> {
    let exe = env::current_exe().map_err(|err| err.to_string())?;
    exe.parent()
        .map(PathBuf::from)
        .ok_or_else(|| "Missing app directory".into())
}

#[derive(Default)]
struct Sessions {
    dev_mode: bool,
    settings: VideoSettings,
    senders: HashMap<String, mpsc::Sender<VideoSettings>>,
}

impl Sessions {
    fn broadcast(&mut self, settings: VideoSettings) {
        self.settings = settings;
        self.senders.retain(|_, tx| tx.send(settings).is_ok());
    }

    // The host configuration is authoritative, including at startup and after
    // external writes. Reset live workers before attempting any disk write.
    fn sync_dev_mode(&mut self, enabled: bool) -> bool {
        self.dev_mode = enabled;
        if self.dev_mode || !(self.settings.preview || self.settings.record) {
            return false;
        }
        self.broadcast(VideoSettings {
            preview: false,
            record: false,
            ..self.settings
        });
        true
    }

    fn close_preview(&mut self, id: u64) -> bool {
        if !self.settings.preview || self.settings.preview_id != id {
            return false;
        }
        self.broadcast(VideoSettings {
            preview: false,
            ..self.settings
        });
        true
    }

    fn apply(&mut self, change: Option<VideoChange>) -> Result<VideoSettings, String> {
        // Ignore delayed UI writes from controls unmounted on leaving developer mode.
        if let Some(change) = change.filter(|_| self.dev_mode) {
            let next = self.settings.update(change);
            save_settings(next)?;
            self.broadcast(next);
        }
        Ok(self.settings)
    }
}

#[derive(Default)]
pub(crate) struct VideoHub(Mutex<Sessions>);

impl VideoHub {
    pub(crate) fn load(dev_mode: bool) -> Self {
        let mut state = Sessions::default();
        if let Ok(app) = root() {
            let path = app.join("recordings/task-video/settings.json");
            if let Ok(bytes) = fs::read(path) {
                state.settings = serde_json::from_slice(&bytes).unwrap_or_default();
            }
        }
        let hub = Self(Mutex::new(state));
        hub.sync_dev_mode(dev_mode);
        hub
    }

    pub(crate) fn sync_dev_mode(&self, enabled: bool) {
        let Ok(mut sessions) = self.0.lock() else {
            return;
        };
        if sessions.sync_dev_mode(enabled) {
            if let Err(err) = save_settings(sessions.settings) {
                log::warn!("Could not save disabled video switches: {err}");
            }
        }
    }

    pub(crate) fn on_state(
        &self,
        app: &AppHandle,
        maa: &Arc<MaaState>,
        instance: &str,
        kind: &str,
    ) {
        if !cfg!(windows) || !matches!(kind, "task-started" | "tasks-completed" | "run-finished") {
            return;
        }
        let Ok(mut sessions) = self.0.lock() else {
            return;
        };
        if kind != "task-started" {
            sessions.senders.remove(instance);
            return;
        }
        let (tx, rx) = mpsc::channel();
        let id = instance.to_owned();
        let state = Arc::downgrade(maa);
        let handle = app.clone();
        let initial = sessions.settings;
        // A disabled session sleeps on the channel until explicitly enabled or stopped.
        let worker = thread::Builder::new()
            .name("task-video".into())
            .spawn(move || {
                if let Err(err) = record(&handle, &state, &id, rx, initial) {
                    log::warn!("Task video stopped: {err}");
                }
            });
        if worker.is_ok() {
            sessions.senders.insert(instance.to_owned(), tx);
        }
    }
}

#[tauri::command]
pub fn task_video_settings(
    hub: tauri::State<'_, VideoHub>,
    change: Option<VideoChange>,
    dev_mode: Option<bool>,
) -> Result<VideoSettings, String> {
    if let Some(enabled) = dev_mode {
        hub.sync_dev_mode(enabled);
    }
    hub.inner()
        .0
        .lock()
        .map_err(|err| err.to_string())?
        .apply(change)
}

#[derive(Serialize)]
pub struct RecordingUsage {
    directory: String,
    movies: Vec<String>,
    bytes: u64,
    freed: u64,
}

#[tauri::command]
pub fn task_recordings(clear: Option<Vec<String>>) -> Result<RecordingUsage, String> {
    let app = root()?;
    let records = super::recording_files::catalog(&app, clear.as_deref().unwrap_or_default())
        .map_err(|err| err.to_string())?;
    Ok(RecordingUsage {
        directory: app
            .join("recordings/task-video")
            .to_string_lossy()
            .into_owned(),
        movies: records.movies,
        bytes: records.bytes,
        freed: records.freed,
    })
}

fn preview_closed(handle: &AppHandle, id: u64) {
    let Some(hub) = handle.try_state::<VideoHub>() else {
        return;
    };
    let Ok(mut sessions) = hub.inner().0.lock() else {
        return;
    };
    if !sessions.close_preview(id) {
        return;
    }
    if let Err(err) = save_settings(sessions.settings) {
        log::warn!("Could not save preview state: {err}");
    }
    drop(sessions);
    let _ = handle.emit("task-video-preview-closed", ());
}

fn spawn_encoder(handle: &AppHandle, app: &Path, instance: &str) -> io::Result<Child> {
    super::recording_files::ensure_directory(app)?;
    let mut command = Command::new(app.join("python/python.exe"));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .args(["-m", "maapetit.agent.task_video"])
        .current_dir(app)
        .env("MAAPETIT_ROOT", app)
        .env("PYTHONUTF8", "1")
        .env("MAAPETIT_VIDEO_CHANNEL", MaaState::video_channel(instance))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let output = child.stdout.take().expect("piped stdout");
    let handle = handle.clone();
    thread::Builder::new()
        .name("preview-events".into())
        .spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if let Some(id) = line
                    .strip_prefix("preview-closed:")
                    .and_then(|s| s.parse().ok())
                {
                    preview_closed(&handle, id);
                }
            }
        })?;
    Ok(child)
}

fn record(
    handle: &AppHandle,
    state: &std::sync::Weak<MaaState>,
    id: &str,
    rx: mpsc::Receiver<VideoSettings>,
    mut opts: VideoSettings,
) -> io::Result<()> {
    let app = root().map_err(io::Error::other)?;
    loop {
        if !(opts.preview || opts.record) {
            let Ok(next) = rx.recv() else { return Ok(()) };
            opts = next;
            continue;
        }
        let mut child = spawn_encoder(handle, &app, id)?;
        let mut child_recorded = false;
        let result = stream(
            state,
            id,
            &rx,
            &mut opts,
            &mut child_recorded,
            child.stdin.take().expect("piped stdin"),
        );
        // EOF also finalizes the last clip on cancellation or failure.
        let status = child.wait()?;
        if !status.success() {
            return Err(io::Error::other(format!("encoder exited with {status}")));
        }
        if child_recorded {
            super::recording_files::keep_recent(&app, opts.clips)?;
        }
        if !result? {
            return Ok(());
        }
    }
}

fn stream(
    state: &std::sync::Weak<MaaState>,
    id: &str,
    rx: &mpsc::Receiver<VideoSettings>,
    opts: &mut VideoSettings,
    recorded: &mut bool,
    mut pipe: impl Write,
) -> io::Result<bool> {
    let start = Instant::now();
    loop {
        let now = Instant::now();
        let Some(maa) = state.upgrade() else {
            return Ok(false);
        };
        if let Some((width, height, index, bgr)) = maa.debug_video_frame(id) {
            // Length-delimited BGR; never pass controller identifiers or raw task payloads.
            let header = serde_json::json!({
                "width":width,"height":height,"step":index+1,
                "elapsed":now.duration_since(start).as_secs_f64(),"settings":opts,
                "previewId":opts.preview_id,
            });
            writeln!(pipe, "{header}")?;
            pipe.write_all(&bgr)?;
            *recorded |= opts.record;
        }
        drop(maa);
        match rx.recv_timeout(Duration::from_millis(167).saturating_sub(now.elapsed())) {
            Ok(next) => {
                // Rotate the writer when recording is switched off, even without a new frame.
                let finish = (opts.record && !next.record) || (!next.preview && !next.record);
                *opts = next;
                if finish {
                    return Ok(true);
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(false),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaving_developer_mode_stops_all_workers_without_resetting_limits() {
        let mut sessions = Sessions::default();
        let (first, rx1) = mpsc::channel();
        let (second, rx2) = mpsc::channel();
        sessions.senders.insert("a".into(), first);
        sessions.senders.insert("b".into(), second);

        assert!(!sessions.sync_dev_mode(true));
        assert_eq!(sessions.settings, VideoSettings::default());
        let active = VideoSettings {
            preview_id: 1,
            preview: true,
            record: true,
            clips: 3,
            minutes: 8,
        };
        sessions.broadcast(active);
        // An unrelated settings save must not revoke a manual opt-in.
        assert!(!sessions.sync_dev_mode(true));
        assert_eq!(sessions.settings, active);
        assert!(sessions.sync_dev_mode(false));
        let off = VideoSettings {
            preview: false,
            record: false,
            ..active
        };
        let late = serde_json::from_str(r#"{"preview":true,"record":true}"#).unwrap();
        assert_eq!(sessions.apply(Some(late)).unwrap(), off);
        assert!(!sessions.sync_dev_mode(true));
        assert_eq!(sessions.settings, off);
        for rx in [rx1, rx2] {
            assert_eq!(rx.try_iter().collect::<Vec<_>>(), [active, off]);
        }
    }

    #[test]
    fn startup_outside_developer_mode_disables_previously_saved_switches() {
        let mut sessions = Sessions::default();
        sessions.settings.preview = true;
        sessions.settings.record = true;
        assert!(sessions.sync_dev_mode(false));
        assert_eq!(sessions.settings, VideoSettings::default());
        assert!(!sessions.sync_dev_mode(true));
        assert_eq!(sessions.settings, VideoSettings::default());
    }

    #[test]
    fn closing_preview_preserves_recording_and_ignores_stale_close_events() {
        let mut sessions = Sessions::default();
        let enabled = || serde_json::from_str(r#"{"preview":true,"record":true}"#).unwrap();
        let initial = sessions.settings.update(enabled());
        sessions.broadcast(initial);
        let (tx, rx) = mpsc::channel();
        sessions.senders.insert("test".into(), tx);
        assert!(sessions.close_preview(initial.preview_id));
        let current = rx.try_recv().unwrap();
        assert!(!current.preview && current.record);
        sessions.broadcast(current.update(enabled()));
        assert!(!sessions.close_preview(initial.preview_id));
        assert!(sessions.settings.preview && sessions.settings.record);
    }

    #[test]
    fn independent_video_switches_and_limits() {
        let defaults = VideoSettings::default();
        assert!(!defaults.preview && !defaults.record);
        let change: VideoChange =
            serde_json::from_str(r#"{"record":true,"minutes":100,"clips":0}"#).unwrap();
        let next = defaults.update(change);
        assert_eq!((next.minutes, next.clips), (30, 1));
        assert!(next.record && !next.preview);
        assert_eq!(
            next.update(serde_json::from_str(r#"{"preview":true}"#).unwrap()),
            VideoSettings {
                preview_id: 1,
                preview: true,
                ..next
            }
        );
    }
}
