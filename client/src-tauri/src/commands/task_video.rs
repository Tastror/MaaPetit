//! Record the controller cache for a run without posting extra capture requests.
//! Only this worker writes to the encoder. Never wait on a child in the task callback.
use maapetit_maa::MaaState;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
pub struct VideoSettings {
    preview: bool,
    record: bool,
    clips: u32,
    minutes: u32,
}

impl Default for VideoSettings {
    fn default() -> Self {
        Self {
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
            preview: change.preview.unwrap_or(self.preview),
            record: change.record.unwrap_or(self.record),
            clips: change.clips.unwrap_or(self.clips).clamp(1, 20),
            minutes: change.minutes.unwrap_or(self.minutes).clamp(1, 30),
        }
    }
}

fn root() -> Result<PathBuf, String> {
    let exe = env::current_exe().map_err(|err| err.to_string())?;
    exe.parent()
        .map(PathBuf::from)
        .ok_or_else(|| "Missing app directory".into())
}

#[derive(Default)]
pub(crate) struct Sessions {
    settings: VideoSettings,
    senders: HashMap<String, mpsc::Sender<VideoSettings>>,
}

#[derive(Default)]
pub(crate) struct VideoHub(Mutex<Sessions>);

impl VideoHub {
    pub(crate) fn load() -> Self {
        let mut state = Sessions::default();
        if let Ok(app) = root() {
            let path = app.join("recordings/task-video/settings.json");
            if let Ok(bytes) = fs::read(path) {
                state.settings = serde_json::from_slice(&bytes).unwrap_or_default();
            }
        }
        Self(Mutex::new(state))
    }

    pub(crate) fn on_state(&self, maa: &Arc<MaaState>, instance: &str, kind: &str) {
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
        let initial = sessions.settings;
        // A disabled session sleeps on the channel until explicitly enabled or stopped.
        let worker = thread::Builder::new()
            .name("task-video".into())
            .spawn(move || {
                if let Err(err) = record(&state, &id, rx, initial) {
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
) -> Result<VideoSettings, String> {
    let mut sessions = hub.inner().0.lock().map_err(|err| err.to_string())?;
    let Some(change) = change else {
        return Ok(sessions.settings);
    };
    let next = sessions.settings.update(change);
    let app = root()?;
    super::recording_files::ensure_directory(&app).map_err(|err| err.to_string())?;
    let path = app.join("recordings/task-video/settings.json");
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec(&next).map_err(|err| err.to_string())?;
    fs::write(&tmp, data).map_err(|err| err.to_string())?;
    fs::rename(tmp, path).map_err(|err| err.to_string())?;
    sessions.settings = next;
    sessions.senders.retain(|_, tx| tx.send(next).is_ok());
    Ok(next)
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

fn spawn_encoder(app: &Path, instance: &str) -> io::Result<Child> {
    super::recording_files::ensure_directory(app)?;
    let mut command = Command::new(app.join("python/python.exe"));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command
        .args(["-m", "maapetit.agent.task_video"])
        .current_dir(app)
        .env("MAAPETIT_ROOT", app)
        .env("PYTHONUTF8", "1")
        .env("MAAPETIT_VIDEO_CHANNEL", MaaState::video_channel(instance))
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
}

fn record(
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
        let mut child = spawn_encoder(&app, id)?;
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
                preview: true,
                ..next
            }
        );
    }
}
