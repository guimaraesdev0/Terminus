use crate::agents::{
    build_agent_launch, default_command_for_provider, discover_agent_session, get_profile,
    AgentProfileSnapshot,
};
use crate::missions::{self, build_mission_dispatch_prompt};
use crate::state::AppState;
use crate::storage::{harness_bin_dir, harness_skill_path, normalize_project_key};
use crate::tokens::{self, ActiveNodeRegistration};
use chrono::Utc;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const SHELL_DATA_FLUSH_MS: u64 = 16;
const SHELL_DATA_MAX_BATCH: usize = 16_384;

const MAX_SHELL_BUFFER: usize = 65536;
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

struct PtyHandle {
    generation: u64,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::ChildKiller + Send + Sync>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellAgentConfig {
    pub id: String,
    pub project_path: String,
    pub role: String,
    pub provider: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_snapshot: Option<AgentProfileSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default)]
    pub resume: bool,
}

static ACTIVE_SHELLS: LazyLock<Mutex<HashMap<String, Arc<Mutex<PtyHandle>>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static SHELL_BUFFERS: LazyLock<Mutex<HashMap<String, String>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static SHELL_PROJECT_PATHS: LazyLock<Mutex<HashMap<String, String>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static SHELL_DIMENSIONS: LazyLock<Mutex<HashMap<String, (u16, u16)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static SHELL_AGENT_CONFIGS: LazyLock<Mutex<HashMap<String, ShellAgentConfig>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static ONBOARDING_SHELL: LazyLock<Mutex<Option<(String, Arc<Mutex<PtyHandle>>)>>> =
    LazyLock::new(|| Mutex::new(None));

fn emit_shell_data_batched(app: AppHandle, id: String, rx: mpsc::Receiver<String>) {
    let mut pending = String::new();
    let mut last_flush = Instant::now();

    let flush = |pending: &mut String| {
        if pending.is_empty() {
            return;
        }
        let text = std::mem::take(pending);
        let _ = app.emit(
            "shell-data",
            json!({
                "id": id,
                "text": text
            }),
        );
    };

    loop {
        match rx.recv_timeout(Duration::from_millis(SHELL_DATA_FLUSH_MS)) {
            Ok(chunk) => {
                pending.push_str(&chunk);
                while pending.len() < SHELL_DATA_MAX_BATCH {
                    match rx.try_recv() {
                        Ok(more) => pending.push_str(&more),
                        Err(_) => break,
                    }
                }
                if pending.len() >= SHELL_DATA_MAX_BATCH
                    || last_flush.elapsed() >= Duration::from_millis(SHELL_DATA_FLUSH_MS)
                {
                    flush(&mut pending);
                    last_flush = Instant::now();
                }
            }
            Err(RecvTimeoutError::Timeout) => {
                flush(&mut pending);
                last_flush = Instant::now();
            }
            Err(RecvTimeoutError::Disconnected) => {
                flush(&mut pending);
                break;
            }
        }
    }
}

pub fn is_shell_running(id: &str) -> bool {
    ACTIVE_SHELLS.lock().unwrap().contains_key(id)
}

pub fn get_agent_config(id: &str) -> Option<ShellAgentConfig> {
    SHELL_AGENT_CONFIGS.lock().unwrap().get(id).cloned()
}

pub fn get_active_shell_sessions() -> Value {
    let shells = ACTIVE_SHELLS.lock().unwrap();
    let paths = SHELL_PROJECT_PATHS.lock().unwrap();
    let configs = SHELL_AGENT_CONFIGS.lock().unwrap();

    let sessions: Vec<Value> = shells
        .keys()
        .map(|id| {
            let cfg = configs.get(id);
            json!({
                "id": id,
                "projectPath": paths.get(id).cloned(),
                "role": cfg.map(|c| c.role.as_str()).unwrap_or("shell"),
                "provider": cfg.map(|c| c.provider.as_str()).unwrap_or("codex"),
                "command": cfg.and_then(|c| c.command.clone()),
                "sessionId": cfg.and_then(|c| c.session_id.clone()),
                "profileId": cfg.and_then(|c| c.profile_id.clone()),
                "profileSnapshot": cfg.and_then(|c| c.profile_snapshot.clone())
            })
        })
        .collect();

    json!({ "success": true, "sessions": sessions })
}

fn build_shell_env(extra: HashMap<String, String>) -> HashMap<String, String> {
    let mut env: HashMap<String, String> = std::env::vars()
        .filter(|(k, _)| k != "ELECTRON_RUN_AS_NODE" && k != "TERMINUS_RUN_AS_CLI")
        .collect();

    let path_key = env
        .keys()
        .find(|k| k.eq_ignore_ascii_case("PATH"))
        .cloned()
        .unwrap_or_else(|| "PATH".to_string());
    let sep = if cfg!(windows) { ";" } else { ":" };
    let current_path = env.get(&path_key).cloned().unwrap_or_default();
    let bin = harness_bin_dir().to_string_lossy().to_string();
    let combined = if current_path.is_empty() {
        bin
    } else {
        format!("{}{}{}", bin, sep, current_path)
    };
    env.insert(path_key, combined);

    for (k, v) in extra {
        env.insert(k, v);
    }
    env
}

pub fn create_shell_session(
    app: &AppHandle,
    state: &AppState,
    id: &str,
    cwd: Option<&str>,
    initial_command: Option<&str>,
    extra_env: Option<HashMap<String, String>>,
    role: &str,
) -> Value {
    let home = dirs::home_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .to_string_lossy()
        .to_string();
    let target_cwd = cwd
        .filter(|p| !p.is_empty() && Path::new(p).exists())
        .unwrap_or(&home)
        .to_string();
    let session_project_path = cwd.filter(|p| !p.is_empty()).unwrap_or(&target_cwd).to_string();

    if ACTIVE_SHELLS.lock().unwrap().contains_key(id) {
        SHELL_PROJECT_PATHS
            .lock()
            .unwrap()
            .insert(id.to_string(), session_project_path);
        return json!({ "success": true });
    }

    let (cols, rows) = SHELL_DIMENSIONS
        .lock()
        .unwrap()
        .get(id)
        .copied()
        .unwrap_or((80, 30));

    let scoped_session =
        state
            .sessions_authority
            .lock()
            .unwrap()
            .issue(&session_project_path, id, role);

    let mut term_env = HashMap::new();
    term_env.insert(
        "TERMINUS_NODE_ID".to_string(),
        scoped_session.orchestrator_node_id.clone(),
    );
    term_env.insert(
        "TERMINUS_PROJECT_PATH".to_string(),
        scoped_session.project_path.clone(),
    );
    term_env.insert("TERMINUS_ROLE".to_string(), scoped_session.role.clone());
    term_env.insert("TERMINUS_SESSION".to_string(), scoped_session.token.clone());
    term_env.insert(
        "TERMINUS_SKILL_PATH".to_string(),
        harness_skill_path().to_string_lossy().to_string(),
    );
    if let Some(url) = state.bridge_url() {
        term_env.insert("TERMINUS_BRIDGE_URL".to_string(), url);
    }
    if let Some(ext) = extra_env {
        for (k, v) in ext {
            term_env.insert(k, v);
        }
    }

    let pty_system = native_pty_system();
    let pair = match pty_system.openpty(PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }) {
        Ok(p) => p,
        Err(err) => {
            state.sessions_authority.lock().unwrap().revoke_node(id);
            return json!({ "success": false, "error": err.to_string() });
        }
    };

    let shell_cmd = if cfg!(windows) {
        "powershell.exe".to_string()
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "bash".to_string())
    };
    let mut cmd = CommandBuilder::new(&shell_cmd);
    if !cfg!(windows) {
        cmd.arg("-il");
    }
    cmd.cwd(&target_cwd);
    cmd.env("TERM", "xterm-256color");
    for (k, v) in build_shell_env(term_env) {
        cmd.env(k, v);
    }

    let mut child = match pair.slave.spawn_command(cmd) {
        Ok(c) => c,
        Err(err) => {
            state.sessions_authority.lock().unwrap().revoke_node(id);
            return json!({ "success": false, "error": err.to_string() });
        }
    };
    drop(pair.slave);

    let killer = child.clone_killer();
    let mut reader = match pair.master.try_clone_reader() {
        Ok(r) => r,
        Err(err) => {
            state.sessions_authority.lock().unwrap().revoke_node(id);
            return json!({ "success": false, "error": err.to_string() });
        }
    };
    let writer = match pair.master.take_writer() {
        Ok(w) => w,
        Err(err) => {
            state.sessions_authority.lock().unwrap().revoke_node(id);
            return json!({ "success": false, "error": err.to_string() });
        }
    };

    let generation = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
    let handle = Arc::new(Mutex::new(PtyHandle {
        generation,
        master: pair.master,
        writer,
        child: killer,
    }));

    ACTIVE_SHELLS
        .lock()
        .unwrap()
        .insert(id.to_string(), handle.clone());
    SHELL_PROJECT_PATHS
        .lock()
        .unwrap()
        .insert(id.to_string(), session_project_path);
    SHELL_BUFFERS
        .lock()
        .unwrap()
        .entry(id.to_string())
        .or_default();

    let init_cmd = initial_command
        .filter(|s| !s.is_empty())
        .map(|s| format!("{}\r", s))
        .unwrap_or_else(|| if cfg!(windows) { "cls\r".to_string() } else { "clear\r".to_string() });
    let id_for_init = id.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        let _ = write_to_shell_session(&id_for_init, &init_cmd);
    });

    let app_clone = app.clone();
    let state_clone = state.clone();
    let id_clone = id.to_string();
    std::thread::spawn(move || {
        let (tx, rx) = mpsc::channel::<String>();
        let emit_handle = {
            let app_emit = app_clone.clone();
            let id_emit = id_clone.clone();
            std::thread::spawn(move || emit_shell_data_batched(app_emit, id_emit, rx))
        };

        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let is_current = ACTIVE_SHELLS
                        .lock()
                        .unwrap()
                        .get(&id_clone)
                        .map(|h| h.lock().unwrap().generation == generation)
                        .unwrap_or(false);
                    if !is_current {
                        break;
                    }
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    {
                        let mut buffers = SHELL_BUFFERS.lock().unwrap();
                        let entry = buffers.entry(id_clone.clone()).or_default();
                        entry.push_str(&text);
                        if entry.len() > MAX_SHELL_BUFFER {
                            let start = entry.len() - MAX_SHELL_BUFFER;
                            let valid_start = entry
                                .char_indices()
                                .map(|(i, _)| i)
                                .find(|&i| i >= start)
                                .unwrap_or(0);
                            *entry = entry[valid_start..].to_string();
                        }
                    }
                    if tx.send(text).is_err() {
                        break;
                    }
                }
            }
        }
        drop(tx);
        let _ = emit_handle.join();
        let _ = child.wait();
        let should_cleanup = {
            let mut shells = ACTIVE_SHELLS.lock().unwrap();
            let matches = shells
                .get(&id_clone)
                .map(|h| h.lock().unwrap().generation == generation)
                .unwrap_or(false);
            if matches {
                shells.remove(&id_clone);
            }
            matches
        };
        if should_cleanup {
            let _ = app_clone.emit("shell-exit", json!({ "id": id_clone }));
            SHELL_AGENT_CONFIGS.lock().unwrap().remove(&id_clone);
            state_clone
                .sessions_authority
                .lock()
                .unwrap()
                .revoke_node(&id_clone);
            tokens::update_node_status(&id_clone, "stopped");
        }
    });

    json!({ "success": true })
}

pub fn write_to_shell_session(id: &str, command: &str) -> Value {
    let maybe_handle = ACTIVE_SHELLS.lock().unwrap().get(id).cloned();
    if let Some(handle) = maybe_handle {
        let mut guard = handle.lock().unwrap();
        if let Err(err) = guard.writer.write_all(command.as_bytes()) {
            return json!({ "success": false, "error": err.to_string() });
        }
        let _ = guard.writer.flush();
        return json!({ "success": true });
    }
    json!({ "success": false, "error": "Process not found" })
}

pub fn resize_shell_session(id: &str, cols: u16, rows: u16) {
    let next_cols = cols.clamp(2, 500);
    let next_rows = rows.clamp(1, 300);
    SHELL_DIMENSIONS
        .lock()
        .unwrap()
        .insert(id.to_string(), (next_cols, next_rows));
    let maybe_handle = ACTIVE_SHELLS.lock().unwrap().get(id).cloned();
    if let Some(handle) = maybe_handle {
        let guard = handle.lock().unwrap();
        let _ = guard.master.resize(PtySize {
            rows: next_rows,
            cols: next_cols,
            pixel_width: 0,
            pixel_height: 0,
        });
    }
}

pub fn get_shell_buffer_snapshot(id: &str) -> Value {
    let text = SHELL_BUFFERS
        .lock()
        .unwrap()
        .get(id)
        .cloned()
        .unwrap_or_default();
    json!({
        "success": true,
        "text": text
    })
}

pub fn kill_shell_session(state: &AppState, id: &str) -> Value {
    state.sessions_authority.lock().unwrap().revoke_node(id);
    SHELL_AGENT_CONFIGS.lock().unwrap().remove(id);
    tokens::update_node_status(id, "stopped");
    let removed = ACTIVE_SHELLS.lock().unwrap().remove(id);
    SHELL_BUFFERS.lock().unwrap().remove(id);
    SHELL_PROJECT_PATHS.lock().unwrap().remove(id);
    if let Some(handle) = removed {
        let mut guard = handle.lock().unwrap();
        let _ = guard.child.kill();
        return json!({ "success": true });
    }
    json!({ "success": false })
}

pub fn kill_all_shells(state: &AppState) {
    let all: Vec<Arc<Mutex<PtyHandle>>> = ACTIVE_SHELLS
        .lock()
        .unwrap()
        .drain()
        .map(|(_, v)| v)
        .collect();
    for handle in all {
        if let Ok(mut guard) = handle.lock() {
            let _ = guard.child.kill();
        }
    }
    SHELL_BUFFERS.lock().unwrap().clear();
    SHELL_PROJECT_PATHS.lock().unwrap().clear();
    SHELL_DIMENSIONS.lock().unwrap().clear();
    SHELL_AGENT_CONFIGS.lock().unwrap().clear();
    state.sessions_authority.lock().unwrap().revoke_all();
}

pub fn configure_shell_agent(
    app: &AppHandle,
    state: &AppState,
    config: ShellAgentConfig,
) -> Value {
    if config.id.is_empty() || config.project_path.is_empty() {
        return json!({ "success": false, "error": "id and projectPath are required." });
    }
    if !Path::new(&config.project_path).exists() {
        return json!({ "success": false, "error": format!("Project path does not exist: {}", config.project_path) });
    }

    if config.role == "shell" {
        kill_shell_session(state, &config.id);
        let _ = app.emit("shell-reset", json!({ "id": config.id }));
        let res = create_shell_session(
            app,
            state,
            &config.id,
            Some(&config.project_path),
            None,
            None,
            "shell",
        );
        if res.get("success").and_then(|v| v.as_bool()) == Some(true) {
            SHELL_AGENT_CONFIGS
                .lock()
                .unwrap()
                .insert(config.id.clone(), config);
        }
        return res;
    }

    let base_cmd = config
        .command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_command_for_provider(&config.provider))
        .to_string();
    if base_cmd.is_empty() {
        return json!({ "success": false, "error": "Agent command is required." });
    }

    let resume_sid = if config.resume {
        config.session_id.as_deref()
    } else {
        None
    };

    let active_mission = if config.role == "orchestrator" {
        missions::get_active(&config.project_path).ok().flatten()
    } else {
        None
    };
    let launch_mission = active_mission.as_ref().filter(|m| {
        m.status == "running"
            && (m.orchestrator_node_id.is_none()
                || m.orchestrator_node_id.as_deref() == Some(&config.id))
    });
    let mission_prompt = launch_mission.map(build_mission_dispatch_prompt);

    let profile: Option<AgentProfileSnapshot> = if let Some(ref snap) = config.profile_snapshot {
        Some(snap.clone())
    } else if let Some(ref pid) = config.profile_id {
        match get_profile(pid, Some(&config.project_path)) {
            Ok(p) => Some(AgentProfileSnapshot::from(&p)),
            Err(err) => return json!({ "success": false, "error": err }),
        }
    } else {
        None
    };

    let launch = match build_agent_launch(
        &config.provider,
        &base_cmd,
        &config.role,
        &config.id,
        &config.project_path,
        profile.clone(),
        mission_prompt.as_deref(),
        resume_sid,
    ) {
        Ok(l) => l,
        Err(err) => return json!({ "success": false, "error": err }),
    };

    kill_shell_session(state, &config.id);
    let _ = app.emit("shell-reset", json!({ "id": config.id }));

    let res = create_shell_session(
        app,
        state,
        &config.id,
        Some(&config.project_path),
        Some(&launch.command),
        Some(launch.environment.clone()),
        &config.role,
    );
    if res.get("success").and_then(|v| v.as_bool()) != Some(true) {
        return res;
    }

    let mut saved_cfg = config.clone();
    saved_cfg.profile_id = profile.as_ref().map(|p| p.id.clone());
    saved_cfg.profile_snapshot = profile.clone();
    saved_cfg.session_id = launch.session_id.clone();
    saved_cfg.resume = false;
    SHELL_AGENT_CONFIGS
        .lock()
        .unwrap()
        .insert(config.id.clone(), saved_cfg);

    if launch.session_id.is_none() {
        spawn_session_watcher(
            app.clone(),
            config.id.clone(),
            config.provider.clone(),
            config.project_path.clone(),
        );
    }

    tokens::register_node(ActiveNodeRegistration {
        node_id: config.id.clone(),
        node_name: profile
            .as_ref()
            .map(|p| p.name.clone())
            .unwrap_or_else(|| config.id.clone()),
        role: config.role.clone(),
        provider: config.provider.clone(),
        project_path: config.project_path.clone(),
        command: Some(launch.command.clone()),
        session_id: launch.session_id.clone(),
        status: "running".to_string(),
    });

    if let Some(m) = active_mission {
        if m.status == "running" && !launch.resumed {
            let prompt = build_mission_dispatch_prompt(&m);
            let node_id = config.id.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1200));
                let _ = write_to_shell_session(&node_id, &prompt);
                std::thread::sleep(Duration::from_millis(120));
                let _ = write_to_shell_session(&node_id, "\r");
            });
        }
    }

    let expires_at = state
        .sessions_authority
        .lock()
        .unwrap()
        .get_by_node(&config.id)
        .map(|s| s.expires_at);

    json!({
        "success": true,
        "launchCommand": launch.command,
        "agentProfile": profile,
        "instructionsPath": launch.instruction_path,
        "agentSessionId": launch.session_id,
        "resumed": launch.resumed,
        "expiresAt": expires_at
    })
}

fn spawn_session_watcher(app: AppHandle, node_id: String, provider: String, project_path: String) {
    if !matches!(
        provider.as_str(),
        "codex" | "opencode" | "gemini" | "antigravity"
    ) {
        return;
    }
    let launched_at = Utc::now().timestamp_millis();
    std::thread::spawn(move || {
        for attempt in 0..30 {
            std::thread::sleep(Duration::from_millis(if attempt < 10 { 3500 } else { 15000 }));
            if !is_shell_running(&node_id) {
                return;
            }
            let claimed: HashSet<String> = SHELL_AGENT_CONFIGS
                .lock()
                .unwrap()
                .iter()
                .filter(|(k, _)| *k != &node_id)
                .filter_map(|(_, v)| v.session_id.clone())
                .collect();

            if let Some(sid) =
                discover_agent_session(&provider, &project_path, launched_at, &claimed)
            {
                if let Some(cfg) = SHELL_AGENT_CONFIGS.lock().unwrap().get_mut(&node_id) {
                    cfg.session_id = Some(sid.clone());
                }
                tokens::update_node_session(&node_id, &sid);
                let _ = app.emit(
                    "agent-session-discovered",
                    json!({
                        "id": node_id,
                        "sessionId": sid
                    }),
                );
                return;
            }
        }
    });
}

pub fn dispatch_mission_if_running(project_path: &str, mission: &missions::Mission) {
    if mission.status != "running" {
        return;
    }
    let norm = normalize_project_key(project_path);
    let target_node = SHELL_AGENT_CONFIGS
        .lock()
        .unwrap()
        .values()
        .find(|cfg| {
            normalize_project_key(&cfg.project_path) == norm
                && cfg.role == "orchestrator"
                && is_shell_running(&cfg.id)
        })
        .map(|cfg| cfg.id.clone());

    if let Some(node_id) = target_node {
        let prompt = build_mission_dispatch_prompt(mission);
        std::thread::spawn(move || {
            let _ = write_to_shell_session(&node_id, &prompt);
            std::thread::sleep(Duration::from_millis(120));
            let _ = write_to_shell_session(&node_id, "\r");
        });
    }
}

pub fn onboarding_start(app: &AppHandle, id: &str, cols: u16, rows: u16) -> Result<Value, String> {
    if !id.starts_with("onboarding-") {
        return Err("Invalid onboarding terminal id.".to_string());
    }
    onboarding_stop(None);

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.clamp(2, 200),
            cols: cols.clamp(2, 500),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let shell_cmd = if cfg!(windows) {
        "powershell.exe".to_string()
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "bash".to_string())
    };
    let mut cmd = CommandBuilder::new(&shell_cmd);
    if !cfg!(windows) {
        cmd.arg("-il");
    }
    if let Some(home) = dirs::home_dir() {
        cmd.cwd(home);
    }
    cmd.env("TERM", "xterm-256color");
    for (k, v) in build_shell_env(HashMap::new()) {
        cmd.env(k, v);
    }

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| e.to_string())?;
    drop(pair.slave);

    let killer = child.clone_killer();
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);

    let handle = Arc::new(Mutex::new(PtyHandle {
        generation,
        master: pair.master,
        writer,
        child: killer,
    }));
    *ONBOARDING_SHELL.lock().unwrap() = Some((id.to_string(), handle));

    let app_clone = app.clone();
    let id_clone = id.to_string();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    let _ = app_clone.emit(
                        "onboarding:terminal-data",
                        json!({
                            "id": id_clone,
                            "text": text
                        }),
                    );
                }
            }
        }
        let status = child.wait().ok();
        let exit_code = status.map(|s| s.exit_code()).unwrap_or(0);
        let _ = app_clone.emit(
            "onboarding:terminal-exit",
            json!({
                "id": id_clone,
                "exitCode": exit_code
            }),
        );
    });

    let shell_name = Path::new(&shell_cmd)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or(shell_cmd);
    Ok(json!({ "id": id, "shell": shell_name }))
}

pub fn onboarding_write(id: &str, data: &str) -> Result<(), String> {
    let guard = ONBOARDING_SHELL.lock().unwrap();
    let Some((ref cur_id, ref handle)) = *guard else {
        return Err("The preview terminal is no longer running.".to_string());
    };
    if cur_id != id {
        return Err("The preview terminal is no longer running.".to_string());
    }
    let mut pty = handle.lock().unwrap();
    pty.writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    let _ = pty.writer.flush();
    Ok(())
}

pub fn onboarding_resize(id: &str, cols: u16, rows: u16) {
    let guard = ONBOARDING_SHELL.lock().unwrap();
    if let Some((ref cur_id, ref handle)) = *guard {
        if cur_id == id {
            let pty = handle.lock().unwrap();
            let _ = pty.master.resize(PtySize {
                rows: rows.clamp(2, 200),
                cols: cols.clamp(2, 500),
                pixel_width: 0,
                pixel_height: 0,
            });
        }
    }
}

pub fn onboarding_stop(id: Option<&str>) {
    let mut guard = ONBOARDING_SHELL.lock().unwrap();
    let should_stop = match (&*guard, id) {
        (Some((cur_id, _)), Some(target)) => cur_id == target,
        (Some(_), None) => true,
        _ => false,
    };
    if should_stop {
        if let Some((_, handle)) = guard.take() {
            let mut pty = handle.lock().unwrap();
            let _ = pty.child.kill();
        }
    }
}
