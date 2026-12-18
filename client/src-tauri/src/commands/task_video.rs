//! Record the controller cache for a run without posting extra capture requests.
//! Only this worker writes to the encoder. Never wait on a child in the task callback.
use maapetit_maa::MaaState;
use maapetit_storage::{get_exe_directory, write_atomic};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread::{self, JoinHandle},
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
    let dir = super::recording_files::ensure_directory(&get_exe_directory()?)
        .map_err(|err| err.to_string())?;
    let data = serde_json::to_vec(&settings).map_err(|err| err.to_string())?;
    write_atomic(&dir.join("settings.json"), data).map_err(|err| err.to_string())
}

#[derive(Default)]
struct Encoder {
    child: Option<Child>,
    #[cfg(windows)]
    job: Option<std::os::windows::io::OwnedHandle>,
    aborted: bool,
}

impl Encoder {
    fn abort(&mut self) {
        self.aborted = true;
        #[cfg(windows)]
        if self.job.take().is_some() {
            return;
        }
        if let Some(child) = &mut self.child {
            if let Err(err) = child.kill() {
                log::warn!("Could not terminate the task video encoder: {err}");
            }
        }
    }
}

struct Worker {
    sender: Option<mpsc::Sender<VideoSettings>>,
    encoder: Arc<Mutex<Encoder>>,
    thread: JoinHandle<()>,
}

#[derive(Default)]
struct Sessions {
    dev_mode: bool,
    settings: VideoSettings,
    workers: HashMap<String, Worker>,
    stopping: bool,
}

impl Sessions {
    fn start(
        &mut self,
        id: &str,
        run: impl FnOnce(mpsc::Receiver<VideoSettings>, VideoSettings, &Mutex<Encoder>) + Send + 'static,
    ) -> io::Result<()> {
        self.workers
            .retain(|_, worker| !worker.thread.is_finished());
        // Both the desktop and the Web API repeat task-started for an append.
        if self.stopping || self.workers.get(id).is_some_and(|w| w.sender.is_some()) {
            return Ok(());
        }
        let (tx, rx) = mpsc::channel();
        let initial = self.settings;
        let previous = self.workers.remove(id);
        // A real restart can arrive while the previous clip is still exporting.
        // Serialize those two runs off the event thread, sharing the shutdown handle.
        let encoder = previous
            .as_ref()
            .map(|w| w.encoder.clone())
            .unwrap_or_default();
        let slot = encoder.clone();
        let thread = thread::Builder::new()
            .name("task-video".into())
            .spawn(move || {
                if let Some(worker) = previous {
                    let _ = worker.thread.join();
                }
                run(rx, initial, &slot);
            })?;
        self.workers.insert(
            id.into(),
            Worker {
                sender: Some(tx),
                encoder,
                thread,
            },
        );
        Ok(())
    }

    fn finish(&mut self, id: &str) {
        if let Some(worker) = self.workers.get_mut(id) {
            // Keep tracking the child until export finishes, including during exit.
            worker.sender = None;
        }
    }

    fn broadcast(&mut self, settings: VideoSettings) {
        self.settings = settings;
        for worker in self.workers.values_mut() {
            if let Some(tx) = &worker.sender {
                let _ = tx.send(settings);
            }
        }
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
        if let Ok(app) = get_exe_directory() {
            if let Ok(Some(folder)) = super::recording_files::directory(&app, false) {
                if let Ok(bytes) = fs::read(folder.join("settings.json")) {
                    state.settings = serde_json::from_slice(&bytes).unwrap_or_default();
                }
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
            sessions.finish(instance);
            return;
        }
        let id = instance.to_owned();
        let state = Arc::downgrade(maa);
        let handle = app.clone();
        if let Err(err) = sessions.start(instance, move |rx, initial, slot| {
            if let Err(err) = record(&handle, &state, &id, rx, initial, slot) {
                log::warn!("Task video stopped: {err}");
            }
        }) {
            log::warn!("Could not start task video worker: {err}");
        }
    }

    pub(crate) fn shutdown(&self) {
        self.shutdown_with_timeout(Duration::from_secs(3));
    }

    fn shutdown_with_timeout(&self, grace: Duration) {
        let workers = {
            let mut sessions = self.0.lock().unwrap_or_else(|e| e.into_inner());
            sessions.stopping = true;
            for worker in sessions.workers.values_mut() {
                worker.sender = None;
            }
            std::mem::take(&mut sessions.workers)
        };
        // One shared deadline for all instances. A preview event may need the hub
        // mutex, and the encoder may be blocking a pipe write or finalizing a clip.
        let wait = |timeout: Duration| {
            let until = Instant::now() + timeout;
            while workers.values().any(|w| !w.thread.is_finished()) && Instant::now() < until {
                thread::sleep(Duration::from_millis(10));
            }
        };
        wait(grace);
        for worker in workers.values().filter(|w| !w.thread.is_finished()) {
            worker
                .encoder
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .abort();
        }
        wait(Duration::from_millis(500));
        for worker in workers.into_values() {
            if worker.thread.is_finished() {
                let _ = worker.thread.join();
            } else {
                log::warn!("Task video worker did not stop before the shutdown deadline");
            }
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
    movies: Vec<String>,
    bytes: u64,
    freed: u64,
}

#[tauri::command]
pub fn task_recording_directory() -> Result<String, String> {
    super::recording_files::ensure_directory(&get_exe_directory()?)
        .map(|dir| dir.to_string_lossy().into_owned())
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn task_recordings(clear: Option<Vec<String>>) -> Result<RecordingUsage, String> {
    let app = get_exe_directory()?;
    let records = super::recording_files::catalog(&app, clear.as_deref().unwrap_or_default())
        .map_err(|err| err.to_string())?;
    Ok(RecordingUsage {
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

fn spawn_encoder(app: &Path, instance: &str) -> io::Result<Child> {
    super::recording_files::ensure_directory(app)?;
    let python =
        maapetit_maa::resolve_agent_exec_path("./python/python.exe", &app.to_string_lossy());
    let mut command = Command::new(python);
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
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
}

// Drain concurrently with stdin so a long OpenCV diagnostic cannot fill the pipe.
fn stderr_tail(mut input: impl Read) -> String {
    let mut tail = Vec::new();
    let mut buf = [0; 2048];
    while let Ok(n) = input.read(&mut buf) {
        if n == 0 {
            break;
        }
        tail.extend_from_slice(&buf[..n]);
        tail.drain(..tail.len().saturating_sub(buf.len()));
    }
    String::from_utf8_lossy(&tail).trim().to_owned()
}

fn run_encoder(
    slot: &Mutex<Encoder>,
    mut child: Child,
    mut event: impl FnMut(&str) + Send,
    feed: impl FnOnce(std::process::ChildStdin) -> io::Result<bool>,
) -> io::Result<bool> {
    #[cfg(windows)]
    let job = maapetit_maa::child_process_job(&child)
        .map_err(|err| {
            log::warn!("Could not group the task video encoder and its descendants: {err}");
        })
        .ok();
    let input = child.stdin.take().expect("piped stdin");
    let output = child.stdout.take().expect("piped stdout");
    let errors = child.stderr.take().expect("piped stderr");
    {
        let mut encoder = slot.lock().unwrap_or_else(|e| e.into_inner());
        if encoder.aborted {
            drop(encoder);
            child.kill()?;
            child.wait()?;
            return Ok(false);
        }
        #[cfg(windows)]
        {
            encoder.job = job;
        }
        encoder.child = Some(child);
    }
    thread::scope(|scope| {
        scope.spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                event(&line);
            }
        });
        scope.spawn(move || {
            let tail = stderr_tail(errors);
            if !tail.is_empty() {
                log::warn!("Task video encoder stderr: {tail}");
            }
        });
        let result = feed(input);
        // EOF finalizes the clip. Never hold the child lock over writes or waits:
        // shutdown must still be able to terminate a hung writer or export.
        loop {
            let mut encoder = slot.lock().unwrap_or_else(|e| e.into_inner());
            let child = encoder.child.as_mut().expect("registered encoder");
            if let Some(status) = child.try_wait()? {
                encoder.child = None;
                #[cfg(windows)]
                {
                    encoder.job = None;
                }
                // A Windows kill-on-close job can report exit code zero even
                // when we interrupted the encoder before it finished exporting.
                if encoder.aborted {
                    return Err(io::Error::new(
                        io::ErrorKind::TimedOut,
                        "task video shutdown timed out",
                    ));
                }
                if !status.success() {
                    return Err(io::Error::other(format!("encoder exited with {status}")));
                }
                return result;
            }
            drop(encoder);
            thread::sleep(Duration::from_millis(20));
        }
    })
}

fn record(
    handle: &AppHandle,
    state: &std::sync::Weak<MaaState>,
    id: &str,
    rx: mpsc::Receiver<VideoSettings>,
    mut opts: VideoSettings,
    slot: &Mutex<Encoder>,
) -> io::Result<()> {
    let app = get_exe_directory().map_err(io::Error::other)?;
    loop {
        // A previous run may have been exporting when this run started and stopped.
        match rx.try_recv() {
            Ok(next) => {
                opts = next;
                continue;
            }
            Err(mpsc::TryRecvError::Disconnected) => return Ok(()),
            Err(mpsc::TryRecvError::Empty) => {}
        }
        if !(opts.preview || opts.record) {
            let Ok(next) = rx.recv() else { return Ok(()) };
            opts = next;
            continue;
        }
        let resume = run_encoder(
            slot,
            spawn_encoder(&app, id)?,
            |line| {
                if let Some(id) = line
                    .strip_prefix("preview-closed:")
                    .and_then(|s| s.parse().ok())
                {
                    preview_closed(handle, id);
                } else if let Some(count) = line
                    .strip_prefix("recording-saved:")
                    .and_then(|s| s.parse().ok())
                {
                    if let Err(err) = super::recording_files::keep_recent(&app, count) {
                        log::warn!("Could not trim task videos: {err}");
                    }
                }
            },
            |pipe| stream(state, id, &rx, &mut opts, pipe),
        )?;
        if !resume {
            return Ok(());
        }
    }
}

fn stream(
    state: &std::sync::Weak<MaaState>,
    id: &str,
    rx: &mpsc::Receiver<VideoSettings>,
    opts: &mut VideoSettings,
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
        }
        drop(maa);
        match rx.recv_timeout(Duration::from_millis(167).saturating_sub(now.elapsed())) {
            Ok(next) => {
                *opts = next;
                if !next.preview && !next.record {
                    return Ok(true);
                }
                // Controls must reach HighGUI and the recorder even with no cached frame.
                let header = serde_json::json!({"settings":next,"previewId":next.preview_id});
                writeln!(pipe, "{header}")?;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(false),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TIMEOUT: Duration = Duration::from_secs(3);

    fn observe(sessions: &mut Sessions, id: &str) -> mpsc::Receiver<VideoSettings> {
        let (tx, rx) = mpsc::channel();
        sessions
            .start(id, move |changes, _, _| {
                for change in changes {
                    if tx.send(change).is_err() {
                        break;
                    }
                }
            })
            .unwrap();
        rx
    }

    #[test]
    fn appending_reuses_the_worker_and_a_new_run_gets_a_fresh_channel() {
        let mut sessions = Sessions::default();
        let first = observe(&mut sessions, "game");
        let duplicate = observe(&mut sessions, "game");
        let opts = VideoSettings {
            record: true,
            ..Default::default()
        };
        sessions.broadcast(opts);
        assert_eq!(first.recv_timeout(TIMEOUT).unwrap(), opts);
        assert_eq!(duplicate.try_recv(), Err(mpsc::TryRecvError::Disconnected));
        sessions.finish("game");
        sessions.finish("game");
        let next = observe(&mut sessions, "game");
        sessions.broadcast(opts);
        assert_eq!(next.recv_timeout(TIMEOUT).unwrap(), opts);
        assert_eq!(first.try_recv(), Err(mpsc::TryRecvError::Disconnected));
    }

    #[test]
    fn shutdown_closes_all_channels_and_rejects_late_starts() {
        let hub = VideoHub::default();
        let one = observe(&mut hub.0.lock().unwrap(), "a");
        let two = observe(&mut hub.0.lock().unwrap(), "b");
        hub.shutdown();
        hub.shutdown();
        let late = observe(&mut hub.0.lock().unwrap(), "a");
        for rx in [one, two, late] {
            assert_eq!(rx.try_recv(), Err(mpsc::TryRecvError::Disconnected));
        }
    }

    #[test]
    fn shutdown_reaps_stalled_export_after_task_completion() {
        const STUB: &str = "MAAPETIT_TEST_STALLED_ENCODER";
        const TEST: &str = "shutdown_reaps_stalled_export_after_task_completion";
        if let Ok(mode) = std::env::var(STUB) {
            if mode == "launcher" && cfg!(windows) {
                // A Windows virtualenv starts a second Python process which inherits
                // the pipes. Killing just the launcher would leave readers blocked.
                let _ = std::io::stdin().read_line(&mut String::new());
                let mut descendant = Command::new(std::env::current_exe().unwrap())
                    .args([TEST, "--nocapture"])
                    .env(STUB, "encoder")
                    .spawn()
                    .unwrap();
                descendant.wait().unwrap();
            } else {
                println!("encoder-ready");
                thread::sleep(Duration::from_secs(15));
            }
            return;
        }
        let hub = VideoHub::default();
        let (ready, started) = mpsc::channel();
        let (done, stopped) = mpsc::channel();
        hub.0
            .lock()
            .unwrap()
            .start("game", move |_, _, slot| {
                let child = Command::new(std::env::current_exe().unwrap())
                    .args([TEST, "--nocapture"])
                    .env(STUB, "launcher")
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                    .unwrap();
                let result = run_encoder(
                    slot,
                    child,
                    |line| {
                        if line.contains("encoder-ready") {
                            ready.send(()).unwrap();
                        }
                    },
                    |pipe| {
                        drop(pipe);
                        Ok(false)
                    },
                );
                done.send(result.unwrap_err().kind()).unwrap();
            })
            .unwrap();
        started.recv_timeout(TIMEOUT).unwrap();
        hub.0.lock().unwrap().finish("game");
        let start = Instant::now();
        hub.shutdown_with_timeout(Duration::from_millis(40));
        assert!(start.elapsed() < TIMEOUT);
        assert_eq!(
            stopped.recv_timeout(TIMEOUT).unwrap(),
            io::ErrorKind::TimedOut
        );
    }

    #[test]
    fn stopping_recording_keeps_preview_alive_even_without_a_frame() {
        let maa = Arc::new(MaaState::default());
        let mut opts = VideoSettings {
            preview: true,
            record: true,
            ..Default::default()
        };
        let (tx, rx) = mpsc::channel();
        tx.send(VideoSettings {
            record: false,
            ..opts
        })
        .unwrap();
        drop(tx);
        let mut out = Vec::new();
        assert!(!stream(&Arc::downgrade(&maa), "empty", &rx, &mut opts, &mut out).unwrap());
        let header: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(header["settings"]["preview"], true);
        assert_eq!(header["settings"]["record"], false);
        assert!(header.get("width").is_none());
    }

    #[test]
    fn bounds_encoder_diagnostics() {
        let data = format!("{}fatal error", "x".repeat(10000));
        let tail = stderr_tail(data.as_bytes());
        assert_eq!(tail.len(), 2048);
        assert!(tail.ends_with("fatal error"));
    }

    #[test]
    fn leaving_developer_mode_stops_all_workers_without_resetting_limits() {
        let mut sessions = Sessions::default();
        let rx1 = observe(&mut sessions, "a");
        let rx2 = observe(&mut sessions, "b");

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
            assert_eq!(rx.recv_timeout(TIMEOUT).unwrap(), active);
            assert_eq!(rx.recv_timeout(TIMEOUT).unwrap(), off);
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
        let rx = observe(&mut sessions, "test");
        assert!(sessions.close_preview(initial.preview_id));
        let current = rx.recv_timeout(TIMEOUT).unwrap();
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
