use crate::agents;
use crate::android;
use crate::browser;
use crate::memory;
use crate::missions;
use crate::state::{AppState, ScopedRuntimeSession};
use crate::storage::{normalize_project_key, resolve_project_storage_dir};
use crate::terminals::{self, ShellAgentConfig};
use base64::Engine;
use chrono::Utc;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use uuid::Uuid;

const START_PAGE_HTML: &str = include_str!("../../public/browser-start.html");

pub async fn start_server(app: AppHandle, state: AppState) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    *state.bridge_port.lock().unwrap() = Some(port);

    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                continue;
            };
            let app_clone = app.clone();
            let state_clone = state.clone();
            tokio::spawn(async move {
                let _ = handle_connection(stream, app_clone, state_clone).await;
            });
        }
    });

    Ok(port)
}

async fn handle_connection(
    mut stream: TcpStream,
    app: AppHandle,
    state: AppState,
) -> Result<(), String> {
    let mut buf = Vec::with_capacity(8192);
    let mut chunk = [0u8; 4096];
    let header_end;

    loop {
        let n = stream.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > 65536 {
            return Err("Header too large".to_string());
        }
    }

    let header_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = header_str.lines();
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");

    if method == "GET" && path.starts_with("/browser-start") {
        return write_http_response(
            &mut stream,
            200,
            "text/html; charset=utf-8",
            START_PAGE_HTML.as_bytes(),
        )
        .await;
    }

    if method == "GET" && path.starts_with("/browser-proxy") {
        return handle_browser_proxy(&mut stream, path).await;
    }

    if method != "POST" || path != "/runtime" {
        let body = serde_json::to_vec(&json!({ "error": "Not found" })).unwrap_or_default();
        return write_http_response(&mut stream, 404, "application/json; charset=utf-8", &body)
            .await;
    }

    let mut content_length = 0usize;
    let mut runtime_token: Option<String> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if key == "content-length" {
                content_length = val.parse::<usize>().unwrap_or(0);
            } else if key == "x-terminus-runtime-token" {
                runtime_token = Some(val.to_string());
            }
        }
    }

    while buf.len() < header_end + content_length {
        let n = stream.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }

    let scoped_session = runtime_token
        .as_deref()
        .and_then(|t| state.sessions_authority.lock().unwrap().authenticate(t));

    let Some(session) = scoped_session else {
        let body = serde_json::to_vec(&json!({ "error": "Unauthorized" })).unwrap_or_default();
        return write_http_response(&mut stream, 401, "application/json; charset=utf-8", &body)
            .await;
    };

    let body_slice = &buf[header_end..(header_end + content_length).min(buf.len())];
    let parsed: Value = serde_json::from_slice(body_slice).unwrap_or_else(|_| json!({}));
    let action = parsed.get("action").and_then(|v| v.as_str()).unwrap_or("");
    let payload = parsed.get("payload").cloned().unwrap_or_else(|| json!({}));

    match handle_action(&app, &state, action, &payload, &session).await {
        Ok(result) => {
            let resp =
                serde_json::to_vec(&json!({ "ok": true, "result": result })).unwrap_or_default();
            write_http_response(&mut stream, 200, "application/json; charset=utf-8", &resp).await
        }
        Err((status, msg)) => {
            let resp =
                serde_json::to_vec(&json!({ "ok": false, "error": msg })).unwrap_or_default();
            write_http_response(&mut stream, status, "application/json; charset=utf-8", &resp).await
        }
    }
}

async fn write_http_response(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
) -> Result<(), String> {
    let reason = match status {
        200 => "OK",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        _ => "Internal Server Error",
    };
    let header = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        status,
        reason,
        content_type,
        body.len()
    );
    stream
        .write_all(header.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.write_all(body).await.map_err(|e| e.to_string())?;
    let _ = stream.flush().await;
    Ok(())
}

pub async fn send_runtime_command(
    app: &AppHandle,
    state: &AppState,
    command: &str,
    payload: Value,
    timeout_ms: u64,
) -> Result<Value, String> {
    let request_id = Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    state
        .runtime_command_resolvers
        .lock()
        .unwrap()
        .insert(request_id.clone(), tx);

    let _ = app.emit(
        "runtime-command",
        json!({
            "requestId": request_id,
            "command": command,
            "payload": payload
        }),
    );

    match tokio::time::timeout(Duration::from_millis(timeout_ms), rx).await {
        Ok(Ok(res)) => res,
        _ => {
            state
                .runtime_command_resolvers
                .lock()
                .unwrap()
                .remove(&request_id);
            Err(format!("Renderer runtime command timed out: {}", command))
        }
    }
}

fn list_runtime_panels(state: &AppState, project_path: &str) -> Vec<Value> {
    let norm = normalize_project_key(project_path);
    let mirror = state.runtime_sessions_mirror.lock().unwrap();
    let Some((_, session)) = mirror
        .iter()
        .find(|(k, _)| normalize_project_key(k) == norm)
    else {
        return Vec::new();
    };
    let Some(panels) = session.get("panels").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    panels
        .iter()
        .map(|panel| {
            let mut p = panel.clone();
            if let Some(obj) = p.as_object_mut() {
                obj.insert(
                    "projectPath".to_string(),
                    Value::String(project_path.to_string()),
                );
                if obj.get("type").and_then(|v| v.as_str()) == Some("shell") {
                    let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
                    obj.insert(
                        "running".to_string(),
                        Value::Bool(terminals::is_shell_running(id)),
                    );
                }
            }
            p
        })
        .collect()
}

fn get_connected_panel_ids(state: &AppState, session: &ScopedRuntimeSession) -> HashSet<String> {
    let norm = normalize_project_key(&session.project_path);
    let mirror = state.runtime_sessions_mirror.lock().unwrap();
    let Some((_, rt_session)) = mirror
        .iter()
        .find(|(k, _)| normalize_project_key(k) == norm)
    else {
        return HashSet::new();
    };
    let Some(conns) = rt_session.get("connections").and_then(|v| v.as_array()) else {
        return HashSet::new();
    };

    let node = &session.orchestrator_node_id;
    let mut set = HashSet::new();
    for conn in conns {
        let from = conn.get("fromId").and_then(|v| v.as_str()).unwrap_or("");
        let to = conn.get("toId").and_then(|v| v.as_str()).unwrap_or("");
        if from == node && to != node {
            set.insert(to.to_string());
        } else if to == node && from != node {
            set.insert(from.to_string());
        }
    }
    set
}

fn assert_connected_panel(
    state: &AppState,
    session: &ScopedRuntimeSession,
    panel_id: &str,
) -> Result<Value, (u16, String)> {
    let connected = get_connected_panel_ids(state, session);
    if !connected.contains(panel_id) {
        return Err((
            403,
            format!("Panel is not connected to this node: {}", panel_id),
        ));
    }
    list_runtime_panels(state, &session.project_path)
        .into_iter()
        .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(panel_id))
        .ok_or_else(|| (500, format!("Panel not found: {}", panel_id)))
}

fn require_orchestrator(session: &ScopedRuntimeSession) -> Result<(), (u16, String)> {
    if session.role != "orchestrator" {
        return Err((
            403,
            "This action requires an orchestrator session.".to_string(),
        ));
    }
    Ok(())
}

fn random_short_id(prefix: &str) -> String {
    let uid = Uuid::new_v4().to_string().replace('-', "");
    format!("{}-{}", prefix, &uid[..6])
}

async fn handle_action(
    app: &AppHandle,
    state: &AppState,
    action: &str,
    payload: &Value,
    session: &ScopedRuntimeSession,
) -> Result<Value, (u16, String)> {
    let project_path = &session.project_path;
    let node_id = &session.orchestrator_node_id;

    match action {
        "whoami" => {
            let panels = list_runtime_panels(state, project_path);
            let self_panel = panels
                .iter()
                .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(node_id))
                .cloned();
            let cfg = terminals::get_agent_config(node_id);
            let connected_ids = get_connected_panel_ids(state, session);
            let connected: Vec<Value> = panels
                .into_iter()
                .filter(|p| {
                    p.get("id")
                        .and_then(|v| v.as_str())
                        .map(|id| connected_ids.contains(id))
                        .unwrap_or(false)
                })
                .map(|p| {
                    json!({
                        "id": p.get("id"),
                        "name": p.get("name"),
                        "type": p.get("type"),
                        "role": p.get("metadata").and_then(|m| m.get("runtime_role")),
                        "provider": p.get("metadata").and_then(|m| m.get("agent_provider")),
                        "running": p.get("running")
                    })
                })
                .collect();

            Ok(json!({
                "nodeId": node_id,
                "name": self_panel.as_ref().and_then(|p| p.get("name")).cloned().unwrap_or(Value::Null),
                "role": session.role,
                "provider": cfg.map(|c| Value::String(c.provider)).unwrap_or(Value::Null),
                "projectPath": project_path,
                "sessionExpiresAt": session.expires_at,
                "connected": connected
            }))
        }
        "list-panels" => {
            let connected_ids = get_connected_panel_ids(state, session);
            let panels: Vec<Value> = list_runtime_panels(state, project_path)
                .into_iter()
                .filter(|p| {
                    p.get("id")
                        .and_then(|v| v.as_str())
                        .map(|id| connected_ids.contains(id))
                        .unwrap_or(false)
                })
                .collect();
            let edges: Vec<Value> = connected_ids
                .iter()
                .map(|to_id| json!({ "fromId": node_id, "toId": to_id }))
                .collect();
            Ok(json!({
                "nodeId": node_id,
                "panels": panels,
                "edges": edges
            }))
        }
        "agent-profile-list" => agents::list_profiles(Some(project_path))
            .map(|p| serde_json::to_value(p).unwrap_or(Value::Null))
            .map_err(|e| (500, e)),
        "agent-profile-get" => {
            let pid = payload
                .get("profileId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            agents::get_profile(pid, Some(project_path))
                .map(|p| serde_json::to_value(p).unwrap_or(Value::Null))
                .map_err(|e| (500, e))
        }
        "create-terminal" => {
            let panel_id = random_short_id("shell");
            let initial_command = payload
                .get("initialCommand")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let name = payload.get("name").and_then(|v| v.as_str());
            let role = payload
                .get("role")
                .and_then(|v| v.as_str())
                .unwrap_or("shell");
            if role == "orchestrator" && session.role != "orchestrator" {
                return Err((
                    403,
                    "Only orchestrators can create another orchestrator.".to_string(),
                ));
            }
            let raw_prov = payload
                .get("provider")
                .and_then(|v| v.as_str())
                .unwrap_or("codex");
            let provider = if raw_prov == "agy" {
                "antigravity"
            } else {
                raw_prov
            };
            let profile_id = payload
                .get("profileId")
                .and_then(|v| v.as_str())
                .map(ToString::to_string);

            let shell_res = if role == "shell" {
                terminals::create_shell_session(
                    app,
                    state,
                    &panel_id,
                    Some(project_path),
                    Some(initial_command),
                    None,
                    "shell",
                )
            } else {
                terminals::configure_shell_agent(
                    app,
                    state,
                    ShellAgentConfig {
                        id: panel_id.clone(),
                        project_path: project_path.clone(),
                        role: role.to_string(),
                        provider: provider.to_string(),
                        command: if initial_command.is_empty() {
                            None
                        } else {
                            Some(initial_command.to_string())
                        },
                        profile_id,
                        profile_snapshot: None,
                        session_id: None,
                        resume: false,
                    },
                )
            };

            if shell_res.get("success").and_then(|v| v.as_bool()) != Some(true) {
                let err = shell_res
                    .get("error")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Failed to create shell session.");
                return Err((500, err.to_string()));
            }

            let metadata = if role == "shell" {
                json!({ "initial_command": initial_command })
            } else {
                json!({
                    "runtime_role": role,
                    "agent_provider": provider,
                    "agent_command": if initial_command.is_empty() { agents::default_command_for_provider(provider) } else { initial_command },
                    "agent_session_id": shell_res.get("agentSessionId"),
                    "agent_profile_id": shell_res.get("agentProfile").and_then(|p| p.get("id")),
                    "agent_profile_snapshot": shell_res.get("agentProfile")
                })
            };

            let res = send_runtime_command(
                app,
                state,
                "create-terminal-panel",
                json!({
                    "projectPath": project_path,
                    "panelId": panel_id,
                    "initialCommand": initial_command,
                    "name": name,
                    "metadata": metadata,
                    "orchestratorNodeId": node_id
                }),
                10000,
            )
            .await
            .map_err(|e| {
                terminals::kill_shell_session(state, &panel_id);
                (500, e)
            })?;

            let mut out = json!({ "panelId": panel_id });
            if let (Some(o1), Some(o2)) = (out.as_object_mut(), res.as_object()) {
                for (k, v) in o2 {
                    o1.insert(k.clone(), v.clone());
                }
            }
            Ok(out)
        }
        "read-terminal" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let panel = assert_connected_panel(state, session, panel_id)?;
            if panel.get("type").and_then(|v| v.as_str()) != Some("shell") {
                return Err((500, format!("Panel is not a terminal: {}", panel_id)));
            }
            let snap = terminals::get_shell_buffer_snapshot(panel_id);
            Ok(json!({
                "panelId": panel_id,
                "running": terminals::is_shell_running(panel_id),
                "text": snap.get("text").and_then(|v| v.as_str()).unwrap_or("")
            }))
        }
        "write-terminal" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let panel = assert_connected_panel(state, session, panel_id)?;
            if panel.get("type").and_then(|v| v.as_str()) != Some("shell") {
                return Err((500, format!("Panel is not a terminal: {}", panel_id)));
            }
            let input = payload.get("input").and_then(|v| v.as_str()).unwrap_or("");
            let append_nl = payload
                .get("appendNewline")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            if !input.is_empty() {
                let r = terminals::write_to_shell_session(panel_id, input);
                if r.get("success").and_then(|v| v.as_bool()) != Some(true) {
                    return Err((500, "Failed to write to terminal.".to_string()));
                }
            }
            if append_nl {
                if !input.is_empty() {
                    tokio::time::sleep(Duration::from_millis(400)).await;
                }
                let r = terminals::write_to_shell_session(panel_id, "\r");
                if r.get("success").and_then(|v| v.as_bool()) != Some(true) {
                    return Err((500, "Failed to write to terminal.".to_string()));
                }
            }
            Ok(json!({ "success": true }))
        }
        "close-panel" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let panel = assert_connected_panel(state, session, panel_id)?;
            if panel.get("type").and_then(|v| v.as_str()) == Some("shell")
                || terminals::is_shell_running(panel_id)
            {
                terminals::kill_shell_session(state, panel_id);
            }
            if panel.get("type").and_then(|v| v.as_str()) == Some("chromium") {
                browser::detach_browser_panel(panel_id);
            }
            send_runtime_command(
                app,
                state,
                "remove-panel",
                json!({ "projectPath": project_path, "panelId": panel_id }),
                10000,
            )
            .await
            .map_err(|e| (500, e))?;
            Ok(json!({ "success": true }))
        }
        "create-browser" => {
            let panel_id = random_short_id("chromium");
            let target = payload
                .get("target")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("terminus://browser/start");
            let name = payload.get("name").and_then(|v| v.as_str());
            let browser_settings = browser::configure_browser(&panel_id, payload.get("settings"))
                .map_err(|e| (500, e))?;
            let res = send_runtime_command(
                app,
                state,
                "create-browser-panel",
                json!({
                    "projectPath": project_path,
                    "panelId": panel_id,
                    "target": target,
                    "name": name,
                    "browserSettings": browser_settings,
                    "orchestratorNodeId": node_id
                }),
                10000,
            )
            .await
            .map_err(|e| (500, e))?;
            let mut out = json!({ "panelId": panel_id });
            if let (Some(o1), Some(o2)) = (out.as_object_mut(), res.as_object()) {
                for (k, v) in o2 {
                    o1.insert(k.clone(), v.clone());
                }
            }
            Ok(out)
        }
        "update-browser" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let _ = assert_connected_panel(state, session, panel_id)?;
            send_runtime_command(
                app,
                state,
                "update-browser-panel",
                json!({
                    "projectPath": project_path,
                    "panelId": panel_id,
                    "target": payload.get("target"),
                    "name": payload.get("name")
                }),
                10000,
            )
            .await
            .map_err(|e| (500, e))?;
            Ok(json!({ "success": true }))
        }
        "browser-get-config" | "browser-configure" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let panel = assert_connected_panel(state, session, panel_id)?;
            if action == "browser-get-config" {
                let settings = panel
                    .get("metadata")
                    .and_then(|m| m.get("browser_settings"))
                    .cloned()
                    .unwrap_or_else(browser::default_browser_settings);
                return Ok(json!({ "panelId": panel_id, "provider": "chromium", "settings": settings }));
            }
            let settings = browser::configure_browser(panel_id, payload.get("settings"))
                .map_err(|e| (500, e))?;
            send_runtime_command(
                app,
                state,
                "update-browser-panel",
                json!({
                    "projectPath": project_path,
                    "panelId": panel_id,
                    "browserSettings": settings
                }),
                10000,
            )
            .await
            .map_err(|e| (500, e))?;
            Ok(json!({ "success": true, "panelId": panel_id, "provider": "chromium", "settings": settings }))
        }
        "browser-network" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let _ = assert_connected_panel(state, session, panel_id)?;
            Ok(browser::list_network(
                panel_id,
                payload
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .map(|n| n as usize),
                payload.get("filter").and_then(|v| v.as_str()),
                payload
                    .get("failed")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
                payload
                    .get("clear")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
            ))
        }
        "browser-request" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let req_id = payload
                .get("requestId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let _ = assert_connected_panel(state, session, panel_id)?;
            browser::get_request(panel_id, req_id).map_err(|e| (500, e))
        }
        "browser-list" => {
            let connected_ids = get_connected_panel_ids(state, session);
            let panels: Vec<Value> = list_runtime_panels(state, project_path)
                .into_iter()
                .filter(|p| {
                    p.get("type").and_then(|v| v.as_str()) == Some("chromium")
                        && p.get("id")
                            .and_then(|v| v.as_str())
                            .map(|id| connected_ids.contains(id))
                            .unwrap_or(false)
                })
                .collect();
            Ok(json!({
                "orchestratorNodeId": node_id,
                "panels": panels
            }))
        }
        "browser-navigate" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let url = payload.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let _ = assert_connected_panel(state, session, panel_id)?;
            send_runtime_command(
                app,
                state,
                "browser-navigate",
                json!({ "projectPath": project_path, "panelId": panel_id, "url": url }),
                30000,
            )
            .await
            .map_err(|e| (500, e))
        }
        "browser-screenshot" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let _ = assert_connected_panel(state, session, panel_id)?;
            let res = send_runtime_command(
                app,
                state,
                "browser-screenshot",
                json!({ "projectPath": project_path, "panelId": panel_id }),
                30000,
            )
            .await
            .map_err(|e| (500, e))?;
            if res.get("ok").and_then(|v| v.as_bool()) == Some(true) {
                if let Some(b64) = res.get("base64").and_then(|v| v.as_str()) {
                    if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                        if let Ok(dir) = resolve_project_storage_dir(project_path) {
                            let shots = dir.join("screenshots");
                            let _ = fs::create_dir_all(&shots);
                            let file = shots.join(format!(
                                "{}-{}.png",
                                panel_id,
                                Utc::now().timestamp_millis()
                            ));
                            let _ = fs::write(&file, bytes);
                            return Ok(json!({
                                "ok": true,
                                "panelId": panel_id,
                                "path": file.to_string_lossy(),
                                "projectPath": project_path
                            }));
                        }
                    }
                }
            }
            Ok(res)
        }
        _ if action.starts_with("browser-") => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let _ = assert_connected_panel(state, session, panel_id)?;
            let mut forwarded = payload.clone();
            if let Some(obj) = forwarded.as_object_mut() {
                obj.insert(
                    "projectPath".to_string(),
                    Value::String(project_path.clone()),
                );
            }
            send_runtime_command(app, state, action, forwarded, 30000)
                .await
                .map_err(|e| (500, e))
        }
        "notepad-list" => {
            let connected_ids = get_connected_panel_ids(state, session);
            let panels: Vec<Value> = list_runtime_panels(state, project_path)
                .into_iter()
                .filter(|p| {
                    p.get("type").and_then(|v| v.as_str()) == Some("notepad")
                        && p.get("id")
                            .and_then(|v| v.as_str())
                            .map(|id| connected_ids.contains(id))
                            .unwrap_or(false)
                })
                .map(|p| {
                    let meta = p.get("metadata");
                    json!({
                        "id": p.get("id"),
                        "name": p.get("name"),
                        "title": meta.and_then(|m| m.get("notepad_title")).or_else(|| p.get("name")),
                        "content": meta.and_then(|m| m.get("notepad_content")).and_then(|v| v.as_str()).unwrap_or("")
                    })
                })
                .collect();
            Ok(json!({
                "orchestratorNodeId": node_id,
                "notepads": panels
            }))
        }
        "notepad-read" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let panel = assert_connected_panel(state, session, panel_id)?;
            let content = panel
                .get("metadata")
                .and_then(|m| m.get("notepad_content"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let title = panel
                .get("metadata")
                .and_then(|m| m.get("notepad_title"))
                .or_else(|| panel.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let lines: Vec<&str> = content.split('\n').collect();
            let out_content = if let Some(tail) = payload.get("tail").and_then(|v| v.as_u64()) {
                let start = lines.len().saturating_sub(tail as usize);
                lines[start..].join("\n")
            } else {
                content.to_string()
            };
            Ok(json!({
                "id": panel_id,
                "title": title,
                "content": out_content,
                "totalLines": if content.is_empty() { 0 } else { lines.len() }
            }))
        }
        "notepad-write" | "notepad-append" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let panel = assert_connected_panel(state, session, panel_id)?;
            let incoming = payload
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let new_content = if action == "notepad-append" {
                let cur = panel
                    .get("metadata")
                    .and_then(|m| m.get("notepad_content"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                format!("{}{}", cur, incoming)
            } else {
                incoming.to_string()
            };
            send_runtime_command(
                app,
                state,
                "update-notepad-panel",
                json!({
                    "projectPath": project_path,
                    "panelId": panel_id,
                    "content": new_content
                }),
                10000,
            )
            .await
            .map_err(|e| (500, e))?;
            Ok(json!({
                "ok": true,
                "panelId": panel_id,
                "length": new_content.len()
            }))
        }
        "notepad-create" => {
            let panel_id = random_short_id("notepad");
            let res = send_runtime_command(
                app,
                state,
                "create-notepad-panel",
                json!({
                    "projectPath": project_path,
                    "panelId": panel_id,
                    "name": payload.get("name"),
                    "content": payload.get("content").and_then(|v| v.as_str()).unwrap_or(""),
                    "orchestratorNodeId": node_id
                }),
                10000,
            )
            .await
            .map_err(|e| (500, e))?;
            let mut out = json!({ "panelId": panel_id });
            if let (Some(o1), Some(o2)) = (out.as_object_mut(), res.as_object()) {
                for (k, v) in o2 {
                    o1.insert(k.clone(), v.clone());
                }
            }
            Ok(out)
        }
        "notepad-update" => {
            let panel_id = payload
                .get("panelId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let _ = assert_connected_panel(state, session, panel_id)?;
            send_runtime_command(
                app,
                state,
                "update-notepad-panel",
                json!({
                    "projectPath": project_path,
                    "panelId": panel_id,
                    "title": payload.get("name"),
                    "content": payload.get("content")
                }),
                10000,
            )
            .await
            .map_err(|e| (500, e))?;
            Ok(json!({ "ok": true, "panelId": panel_id }))
        }
        "notepad-connect" | "notepad-disconnect" => {
            let notepad_id = payload
                .get("notepadId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let target_node = payload
                .get("targetNodeId")
                .and_then(|v| v.as_str())
                .unwrap_or(node_id);
            let cmd = if action == "notepad-connect" {
                "connect-nodes"
            } else {
                "disconnect-nodes"
            };
            send_runtime_command(
                app,
                state,
                cmd,
                json!({
                    "projectPath": project_path,
                    "fromId": target_node,
                    "toId": notepad_id
                }),
                10000,
            )
            .await
            .map_err(|e| (500, e))?;
            Ok(json!({ "ok": true, "fromId": target_node, "toId": notepad_id }))
        }
        "mission-list" => {
            require_orchestrator(session)?;
            let status = payload.get("status").and_then(|v| v.as_str());
            let list = missions::list(project_path, status).map_err(|e| (500, e))?;
            Ok(json!({ "missions": list }))
        }
        "mission-get" => {
            require_orchestrator(session)?;
            let mid = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let m = missions::get(project_path, mid).map_err(|e| (500, e))?;
            Ok(json!({ "mission": m }))
        }
        "mission-get-active" => {
            require_orchestrator(session)?;
            let m = missions::get_active(project_path).map_err(|e| (500, e))?;
            Ok(json!({ "mission": m }))
        }
        "mission-set-active" => {
            require_orchestrator(session)?;
            let mid = payload.get("missionId").and_then(|v| v.as_str());
            let m = missions::set_active(project_path, mid, "orchestrator:cli")
                .map_err(|e| (500, e))?;
            let _ = app.emit("missions-changed", json!({ "projectPath": project_path }));
            if let Some(ref mission) = m {
                terminals::dispatch_mission_if_running(project_path, mission);
            }
            Ok(json!({ "mission": m }))
        }
        "mission-create" => {
            require_orchestrator(session)?;
            let input = payload.get("input").cloned().unwrap_or_else(|| json!({}));
            let m = missions::create(project_path, &input, "orchestrator:cli")
                .map_err(|e| (500, e))?;
            let _ = app.emit("missions-changed", json!({ "projectPath": project_path }));
            Ok(json!({ "mission": m }))
        }
        "mission-update" => {
            require_orchestrator(session)?;
            let mid = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let rev = payload
                .get("expectedRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let patch = payload.get("patch").cloned().unwrap_or_else(|| json!({}));
            let m = missions::update(project_path, mid, rev, &patch, "orchestrator:cli")
                .map_err(|e| (500, e))?;
            let _ = app.emit("missions-changed", json!({ "projectPath": project_path }));
            Ok(json!({ "mission": m }))
        }
        "mission-transition" => {
            require_orchestrator(session)?;
            let mid = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let status = payload.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let rev = payload
                .get("expectedRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let m = missions::transition(project_path, mid, status, rev, "orchestrator:cli")
                .map_err(|e| (500, e))?;
            let _ = app.emit("missions-changed", json!({ "projectPath": project_path }));
            terminals::dispatch_mission_if_running(project_path, &m);
            Ok(json!({ "mission": m }))
        }
        "mission-task-create" => {
            require_orchestrator(session)?;
            let mid = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let rev = payload
                .get("expectedRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let input = payload.get("input").cloned().unwrap_or_else(|| json!({}));
            let m = missions::create_task(project_path, mid, rev, &input, "orchestrator:cli")
                .map_err(|e| (500, e))?;
            let _ = app.emit("missions-changed", json!({ "projectPath": project_path }));
            Ok(json!({ "mission": m }))
        }
        "mission-task-update" => {
            require_orchestrator(session)?;
            let mid = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let tid = payload.get("taskId").and_then(|v| v.as_str()).unwrap_or("");
            let rev = payload
                .get("expectedRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let patch = payload.get("patch").cloned().unwrap_or_else(|| json!({}));
            let m =
                missions::update_task(project_path, mid, tid, rev, &patch, "orchestrator:cli")
                    .map_err(|e| (500, e))?;
            let _ = app.emit("missions-changed", json!({ "projectPath": project_path }));
            Ok(json!({ "mission": m }))
        }
        "mission-submit-report" => {
            require_orchestrator(session)?;
            let mid = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let rev = payload
                .get("expectedRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let input = payload.get("input").cloned().unwrap_or_else(|| json!({}));
            let m = missions::submit_report(project_path, mid, rev, &input, "orchestrator:cli")
                .map_err(|e| (500, e))?;
            let _ = app.emit("missions-changed", json!({ "projectPath": project_path }));
            Ok(json!({ "mission": m }))
        }
        _ if action.starts_with("memory-") => {
            handle_memory_action(app, action, payload, session)
        }
        _ if action.starts_with("android-") => {
            handle_android_action(app, state, action, payload, session).await
        }
        _ => Err((500, format!("Unsupported runtime bridge action: {}", action))),
    }
}

async fn handle_android_action(
    app: &AppHandle,
    state: &AppState,
    action: &str,
    payload: &Value,
    session: &ScopedRuntimeSession,
) -> Result<Value, (u16, String)> {
    if action == "android-devices" {
        let devices = android::list_devices().map_err(|e| (500, e))?;
        return Ok(json!({ "devices": devices }));
    }
    if action == "android-open" {
        let serial = payload.get("serial").and_then(|v| v.as_str()).unwrap_or("");
        android::assert_device_online(serial).map_err(|e| (500, e))?;
        let panel_id = random_short_id("android");
        let res = send_runtime_command(
            app,
            state,
            "create-android-panel",
            json!({
                "projectPath": session.project_path,
                "panelId": panel_id,
                "serial": serial,
                "name": payload.get("name"),
                "orchestratorNodeId": session.orchestrator_node_id
            }),
            10000,
        )
        .await
        .map_err(|e| (500, e))?;
        return Ok(json!({ "panelId": panel_id, "result": res }));
    }

    let panel_id = payload
        .get("panelId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let panel = assert_connected_panel(state, session, panel_id)?;
    let serial = panel
        .get("metadata")
        .and_then(|m| m.get("android_serial"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| (500, format!("Android panel has no device serial: {}", panel_id)))?;

    match action {
        "android-info" => {
            let devices = android::list_devices().unwrap_or_default();
            let device = devices.into_iter().find(|d| d.serial == serial);
            let screen = android::shell(serial, "wm size").unwrap_or_default();
            Ok(json!({
                "panelId": panel_id,
                "serial": serial,
                "device": device,
                "screen": screen.trim(),
                "foreground": android::current_app(serial)
            }))
        }
        "android-screenshot" => {
            let png = android::screencap(serial).map_err(|e| (500, e))?;
            let (width, height) = android::png_size(&png);
            let dir = resolve_project_storage_dir(&session.project_path)
                .map_err(|e| (500, e))?
                .join("screenshots");
            let _ = fs::create_dir_all(&dir);
            let path = dir.join(format!("{}-{}.png", panel_id, Utc::now().timestamp_millis()));
            let _ = fs::write(&path, &png);
            Ok(json!({
                "ok": true,
                "panelId": panel_id,
                "path": path.to_string_lossy(),
                "width": width,
                "height": height
            }))
        }
        "android-ui" => {
            let nodes = android::dump_ui(serial).map_err(|e| (500, e))?;
            let limit = payload
                .get("limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(200)
                .clamp(1, 1000) as usize;
            let count = nodes.len();
            let slice: Vec<Value> = nodes.into_iter().take(limit).collect();
            Ok(json!({ "panelId": panel_id, "count": count, "elements": slice }))
        }
        "android-tap" => {
            let x = payload.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let y = payload.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0);
            if payload.get("long").and_then(|v| v.as_bool()).unwrap_or(false) {
                android::long_press(serial, x, y).map_err(|e| (500, e))?;
            } else {
                android::tap(serial, x, y).map_err(|e| (500, e))?;
            }
            Ok(json!({ "ok": true, "x": x, "y": y }))
        }
        "android-swipe" => {
            let dur = payload
                .get("durationMs")
                .and_then(|v| v.as_u64())
                .unwrap_or(300) as u32;
            let x1 = payload.get("x1").and_then(|v| v.as_f64()).unwrap_or(500.0);
            let y1 = payload.get("y1").and_then(|v| v.as_f64()).unwrap_or(1500.0);
            let x2 = payload.get("x2").and_then(|v| v.as_f64()).unwrap_or(500.0);
            let y2 = payload.get("y2").and_then(|v| v.as_f64()).unwrap_or(500.0);
            android::swipe(serial, x1, y1, x2, y2, dur).map_err(|e| (500, e))?;
            Ok(json!({ "ok": true }))
        }
        "android-type" => {
            let text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("");
            android::type_text(serial, text).map_err(|e| (500, e))?;
            if payload
                .get("submit")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                let _ = android::press_key(serial, "enter");
            }
            Ok(json!({ "ok": true }))
        }
        "android-key" => {
            if let Some(keys) = payload.get("keys").and_then(|v| v.as_array()) {
                for k in keys.iter().filter_map(|v| v.as_str()) {
                    android::press_key(serial, k).map_err(|e| (500, e))?;
                }
            }
            Ok(json!({ "ok": true }))
        }
        "android-app" => Ok(json!({ "panelId": panel_id, "foreground": android::current_app(serial) })),
        "android-apps" => {
            let sys = payload
                .get("system")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let pkgs = android::list_packages(serial, sys).map_err(|e| (500, e))?;
            Ok(json!({ "panelId": panel_id, "packages": pkgs }))
        }
        "android-launch" => {
            let pkg = payload
                .get("package")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            android::launch_app(serial, pkg).map_err(|e| (500, e))?;
            Ok(json!({ "ok": true, "foreground": android::current_app(serial) }))
        }
        "android-stop" => {
            let pkg = payload
                .get("package")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            android::stop_app(serial, pkg).map_err(|e| (500, e))?;
            Ok(json!({ "ok": true }))
        }
        "android-url" => {
            let url = payload.get("url").and_then(|v| v.as_str()).unwrap_or("");
            android::open_url(serial, url).map_err(|e| (500, e))?;
            Ok(json!({ "ok": true }))
        }
        "android-install" => {
            let apk = payload.get("apk").and_then(|v| v.as_str()).unwrap_or("");
            let path = if Path::new(apk).is_absolute() {
                Path::new(apk).to_path_buf()
            } else {
                Path::new(&session.project_path).join(apk)
            };
            let out = android::install_apk(serial, &path).map_err(|e| (500, e))?;
            Ok(json!({ "ok": out.to_lowercase().contains("success"), "output": out.trim() }))
        }
        "android-logcat" => {
            let lines = payload
                .get("lines")
                .and_then(|v| v.as_u64())
                .unwrap_or(200) as usize;
            let prio = payload.get("priority").and_then(|v| v.as_str());
            let out = android::logcat(serial, lines, prio).map_err(|e| (500, e))?;
            let list: Vec<&str> = out.lines().collect();
            Ok(json!({ "panelId": panel_id, "lines": list }))
        }
        "android-location" => {
            if let (Some(lat), Some(lng)) = (
                payload.get("lat").and_then(|v| v.as_f64()),
                payload.get("lng").and_then(|v| v.as_f64()),
            ) {
                let alt = payload.get("alt").and_then(|v| v.as_f64());
                let loc = android::set_location(serial, lat, lng, alt).map_err(|e| (500, e))?;
                return Ok(json!({ "ok": true, "location": loc }));
            }
            Ok(json!({
                "panelId": panel_id,
                "lastFix": android::get_last_fix(serial),
                "route": android::route_status(serial)
            }))
        }
        "android-shell" => {
            let cmd = payload
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let out = android::shell(serial, cmd).map_err(|e| (500, e))?;
            Ok(json!({ "panelId": panel_id, "output": out }))
        }
        _ => Err((500, format!("Unsupported Android action: {}", action))),
    }
}

fn handle_memory_action(
    app: &AppHandle,
    action: &str,
    payload: &Value,
    session: &ScopedRuntimeSession,
) -> Result<Value, (u16, String)> {
    let project_path = &session.project_path;
    let author = format!("{}:{}", session.role, session.orchestrator_node_id);

    match action {
        "memory-list" => {
            let filter_type = payload.get("type").and_then(|v| v.as_str());
            let filter_tag = payload.get("tag").and_then(|v| v.as_str());
            let notes = memory::list_memories(project_path, filter_type, filter_tag)
                .map_err(|e| (500, e))?;
            Ok(json!({ "count": notes.len(), "memories": notes }))
        }
        "memory-search" => {
            let query = payload.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let filter_type = payload.get("type").and_then(|v| v.as_str());
            let filter_tag = payload.get("tag").and_then(|v| v.as_str());
            let limit = payload
                .get("limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(8) as usize;
            let hits = memory::search_memories(project_path, query, filter_type, filter_tag, limit)
                .map_err(|e| (500, e))?;
            Ok(json!({ "query": query, "count": hits.len(), "results": hits }))
        }
        "memory-read" => {
            let slug = payload.get("slug").and_then(|v| v.as_str()).unwrap_or("");
            let note = memory::read_memory(project_path, slug).map_err(|e| (404, e))?;
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-write" => {
            let slug = payload
                .get("slug")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let title = payload
                .get("title")
                .and_then(|v| v.as_str())
                .map(ToString::to_string);
            let memory_type = payload
                .get("type")
                .or_else(|| payload.get("memoryType"))
                .and_then(|v| v.as_str())
                .map(ToString::to_string);
            let tags = payload.get("tags").and_then(|v| v.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(ToString::to_string))
                    .collect()
            });
            let links = payload.get("links").and_then(|v| v.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(ToString::to_string))
                    .collect()
            });
            let content = payload
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let note = memory::write_memory(
                project_path,
                memory::WriteMemoryInput {
                    slug,
                    title,
                    memory_type,
                    tags,
                    links,
                    content,
                    author: Some(author),
                },
            )
            .map_err(|e| (500, e))?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": note.slug }),
            );
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-append" => {
            let slug = payload.get("slug").and_then(|v| v.as_str()).unwrap_or("");
            let content = payload
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let note = memory::append_memory(project_path, slug, content, Some(&author))
                .map_err(|e| (500, e))?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": note.slug }),
            );
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-link" => {
            let from_slug = payload.get("from").and_then(|v| v.as_str()).unwrap_or("");
            let to_slug = payload.get("to").and_then(|v| v.as_str()).unwrap_or("");
            let note = memory::link_memory(project_path, from_slug, to_slug, Some(&author))
                .map_err(|e| (500, e))?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": note.slug }),
            );
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-delete" => {
            require_orchestrator(session)?;
            let slug = payload.get("slug").and_then(|v| v.as_str()).unwrap_or("");
            let res = memory::delete_memory(project_path, slug).map_err(|e| (404, e))?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": slug }),
            );
            Ok(res)
        }
        "memory-graph" => {
            let graph = memory::get_memory_graph(project_path).map_err(|e| (500, e))?;
            Ok(serde_json::to_value(graph).unwrap_or(Value::Null))
        }
        "memory-handoff" => {
            let summary = payload
                .get("summary")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let next_steps = payload.get("nextSteps").and_then(|v| v.as_str());
            let files: Vec<String> = payload
                .get("files")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(ToString::to_string))
                        .collect()
                })
                .unwrap_or_default();
            let links: Vec<String> = payload
                .get("links")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(ToString::to_string))
                        .collect()
                })
                .unwrap_or_default();
            let note = memory::create_handoff(
                project_path,
                summary,
                next_steps,
                files,
                links,
                Some(&author),
            )
            .map_err(|e| (500, e))?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": note.slug }),
            );
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        _ => Err((500, format!("Unsupported memory action: {}", action))),
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn query_param(path: &str, key: &str) -> Option<String> {
    let query = path.split_once('?')?.1;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == key {
            return Some(percent_decode(v));
        }
    }
    None
}

async fn handle_browser_proxy(stream: &mut TcpStream, path: &str) -> Result<(), String> {
    let Some(target_url) = query_param(path, "url").filter(|u| !u.trim().is_empty()) else {
        return write_http_response(stream, 400, "text/plain; charset=utf-8", b"Missing url").await;
    };
    if target_url.starts_with("terminus://") || target_url.starts_with("about:") {
        return write_http_response(
            stream,
            200,
            "text/html; charset=utf-8",
            START_PAGE_HTML.as_bytes(),
        )
        .await;
    }
    if !target_url.starts_with("http://") && !target_url.starts_with("https://") {
        let msg = format!("Unsupported URL scheme: {}", target_url);
        return write_http_response(stream, 400, "text/plain; charset=utf-8", msg.as_bytes()).await;
    }

    let url_clone = target_url.clone();
    let fetched = tokio::task::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(8))
            .timeout_read(Duration::from_secs(15))
            .build();
        let req = agent
            .get(&url_clone)
            .set(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            )
            .set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
        match req.call() {
            Ok(resp) => {
                let final_url = resp.get_url().to_string();
                let ct = resp.content_type().to_string();
                let mut data = Vec::new();
                let _ = std::io::Read::take(resp.into_reader(), 10 * 1024 * 1024)
                    .read_to_end(&mut data);
                Ok((200u16, ct, final_url, data))
            }
            Err(ureq::Error::Status(code, resp)) => {
                let final_url = resp.get_url().to_string();
                let ct = resp.content_type().to_string();
                let mut data = Vec::new();
                let _ = std::io::Read::take(resp.into_reader(), 2 * 1024 * 1024)
                    .read_to_end(&mut data);
                Ok((code, ct, final_url, data))
            }
            Err(e) => Err(e.to_string()),
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match fetched {
        Ok((status, content_type, final_url, bytes)) => {
            if content_type.contains("text/html") {
                let html = String::from_utf8_lossy(&bytes).to_string();
                let base_tag = format!("<base href=\"{}\">", final_url.replace('"', "&quot;"));
                let rewritten = if let Some(idx) = html.to_ascii_lowercase().find("<head>") {
                    let insert_at = idx + 6;
                    format!("{}{}{}", &html[..insert_at], base_tag, &html[insert_at..])
                } else {
                    format!("{}{}", base_tag, html)
                };
                write_http_response(
                    stream,
                    status,
                    "text/html; charset=utf-8",
                    rewritten.as_bytes(),
                )
                .await
            } else {
                let ct = if content_type.is_empty() {
                    "application/octet-stream"
                } else {
                    content_type.as_str()
                };
                write_http_response(stream, status, ct, &bytes).await
            }
        }
        Err(err) => {
            let html = format!(
                "<!doctype html><html><body style='background:#0b0c0e;color:#d4d4d8;font-family:monospace;padding:24px'><h3>Failed to load {}</h3><pre style='color:#f87171'>{}</pre></body></html>",
                target_url, err
            );
            write_http_response(stream, 502, "text/html; charset=utf-8", html.as_bytes()).await
        }
    }
}
