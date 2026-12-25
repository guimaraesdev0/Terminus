pub mod agents;
pub mod image_prompt;
pub mod android;
pub mod browser;
pub mod browser_proxy;
pub mod cli;
pub mod memory;
pub mod missions;
pub mod runtime_bridge;
pub mod settings;
pub mod state;
pub mod storage;
pub mod terminals;
pub mod tokens;

use chrono::Utc;
use serde_json::{json, Value};
use state::AppState;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent,
};

fn arg_str(args: &[Value], index: usize) -> Option<String> {
    args.get(index).and_then(|v| v.as_str()).map(ToString::to_string)
}

#[tauri::command]
async fn ipc_invoke(
    app: AppHandle,
    state: State<'_, AppState>,
    channel: String,
    args: Vec<Value>,
) -> Result<Value, String> {
    match channel.as_str() {
        // Window management
        "window-minimize" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.minimize();
            }
            Ok(Value::Null)
        }
        "window-maximize" => {
            if let Some(window) = app.get_webview_window("main") {
                if window.is_maximized().unwrap_or(false) {
                    let _ = window.unmaximize();
                } else {
                    let _ = window.maximize();
                }
            }
            Ok(Value::Null)
        }
        "window-close" => {
            let minimize = *state.minimize_to_close.lock().unwrap();
            let quitting = *state.is_quitting.lock().unwrap();
            if !quitting && minimize {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            } else {
                terminals::kill_all_shells(&state);
                terminals::onboarding_stop(None);
                android::stop_all_routes();
                app.exit(0);
            }
            Ok(Value::Null)
        }
        "window-zoom-in" => {
            let mut level = state.zoom_level.lock().unwrap();
            *level = (*level + 0.5).clamp(-4.0, 5.0);
            let factor = 1.2_f64.powf(*level);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_zoom(factor);
            }
            Ok(json!({ "level": *level, "factor": factor }))
        }
        "window-zoom-out" => {
            let mut level = state.zoom_level.lock().unwrap();
            *level = (*level - 0.5).clamp(-4.0, 5.0);
            let factor = 1.2_f64.powf(*level);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_zoom(factor);
            }
            Ok(json!({ "level": *level, "factor": factor }))
        }
        "window-zoom-reset" => {
            let mut level = state.zoom_level.lock().unwrap();
            *level = 0.0;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_zoom(1.0);
            }
            Ok(json!({ "level": 0.0, "factor": 1.0 }))
        }

        // System & metadata
        "get-version" => Ok(json!(app.package_info().version.to_string())),
        "get-system-info" => Ok(settings::get_system_info()),
        "get-memory-usage" => Ok(settings::get_memory_usage()),
        "open-feedback" => {
            let kind = arg_str(&args, 0).unwrap_or_else(|| "portal".to_string());
            let crash_id = arg_str(&args, 1);
            Ok(json!(settings::open_feedback_portal(
                &kind,
                crash_id.as_deref()
            )))
        }
        "save-crash-report" => {
            let payload = args.first().cloned().unwrap_or(Value::Null);
            Ok(settings::persist_crash_report(&payload))
        }
        "open-external-url" => {
            let url = arg_str(&args, 0).unwrap_or_default();
            Ok(settings::open_external_url(&url))
        }

        // Theme & appearance
        "get-theme" => Ok(settings::get_theme()),
        "save-theme" => {
            if let Some(theme) = args.first() {
                let ok = settings::save_theme(theme);
                if ok {
                    let _ = app.emit("theme-updated", theme);
                }
                Ok(json!(ok))
            } else {
                Ok(json!(false))
            }
        }
        "get-system-fonts" => Ok(json!(settings::get_system_fonts())),

        // Project directory & files
        "select-directory" => Ok(match settings::select_directory() {
            Some(path) => json!(path),
            None => Value::Null,
        }),
        "check-project-directory" => {
            let dir = arg_str(&args, 0).unwrap_or_default();
            Ok(settings::check_project_directory(&dir))
        }
        "get-recent-projects" => Ok(settings::get_recent_projects()),
        "save-recent-project" => {
            let project = args.first().cloned().unwrap_or_else(|| json!({}));
            Ok(settings::save_recent_project(&project))
        }
        "list-directory-files" => {
            let dir = arg_str(&args, 0).unwrap_or_default();
            Ok(json!(settings::list_directory_files(&dir)))
        }
        "open-project-folder" => {
            let dir = arg_str(&args, 0).unwrap_or_default();
            Ok(settings::open_project_folder(&dir))
        }

        // Browser portal support
        "browser:prepare" => {
            let first = args.first().cloned().unwrap_or_else(|| json!({}));
            let panel_id = first
                .get("panelId")
                .and_then(|v| v.as_str())
                .or_else(|| first.as_str())
                .unwrap_or("default");
            let settings_in = first.get("settings");
            let cfg = browser::configure_browser(panel_id, settings_in)?;
            let port = state.bridge_port.lock().unwrap().unwrap_or(0);
            let start_url = format!("http://127.0.0.1:{}/browser-start", port);
            Ok(json!({
                "partition": format!("persist:terminus-browser-{}", panel_id),
                "startUrl": start_url,
                "settings": cfg
            }))
        }
        "browser:attach-cdp" => Ok(json!({ "attached": true })),
        "browser:detach-cdp" => {
            if let Some(panel_id) = arg_str(&args, 0) {
                browser::detach_browser_panel(&panel_id);
            }
            Ok(json!({ "success": true }))
        }

        // Android device & emulator integration
        "android:devices" => {
            let res = tokio::task::spawn_blocking(android::list_devices)
                .await
                .map_err(|e| e.to_string())?;
            match res {
                Ok(devices) => Ok(json!({ "success": true, "devices": devices })),
                Err(err) => Ok(json!({ "success": false, "error": err, "devices": [] })),
            }
        }
        "android:route-status" => {
            let serial = arg_str(&args, 0).unwrap_or_default();
            Ok(json!({
                "route": android::route_status(&serial),
                "lastFix": android::get_last_fix(&serial)
            }))
        }
        "android:route-stop" => {
            let serial = arg_str(&args, 0).unwrap_or_default();
            Ok(json!({
                "route": android::stop_route(&serial)
            }))
        }
        "android:screencap" => {
            let serial = arg_str(&args, 0).unwrap_or_default();
            let res = tokio::task::spawn_blocking(move || android::screencap_base64(&serial))
                .await
                .map_err(|e| e.to_string())?;
            match res {
                Ok(val) => Ok(val),
                Err(err) => Ok(json!({ "success": false, "error": err })),
            }
        }
        "android:input" => {
            let input_obj = args.first().cloned().unwrap_or_else(|| json!({}));
            let serial = input_obj
                .get("serial")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let kind = input_obj
                .get("kind")
                .or_else(|| input_obj.get("action"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let res = tokio::task::spawn_blocking(move || -> Result<(), String> {
                match kind.as_str() {
                    "tap" => {
                        let x = input_obj.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let y = input_obj.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        android::tap(&serial, x, y)
                    }
                    "longPress" => {
                        let x = input_obj.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let y = input_obj.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        android::long_press(&serial, x, y)
                    }
                    "swipe" => {
                        let x1 = input_obj.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let y1 = input_obj.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let x2 = input_obj
                            .get("x2")
                            .or_else(|| input_obj.get("endX"))
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.0);
                        let y2 = input_obj
                            .get("y2")
                            .or_else(|| input_obj.get("endY"))
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.0);
                        let duration = input_obj
                            .get("durationMs")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(300) as u32;
                        android::swipe(&serial, x1, y1, x2, y2, duration)
                    }
                    "text" | "type" => {
                        let text = input_obj.get("text").and_then(|v| v.as_str()).unwrap_or("");
                        android::type_text(&serial, text)
                    }
                    "key" => {
                        let key = input_obj
                            .get("key")
                            .and_then(|v| v.as_str())
                            .unwrap_or("enter");
                        android::press_key(&serial, key)
                    }
                    other => Err(format!("Unsupported Android input kind: {}", other)),
                }
            })
            .await
            .map_err(|e| e.to_string())?;
            match res {
                Ok(()) => Ok(json!({ "success": true })),
                Err(err) => Ok(json!({ "success": false, "error": err })),
            }
        }

        // Agent profiles
        "agents:list" => {
            let project_path = args
                .first()
                .and_then(|v| v.get("projectPath"))
                .and_then(|v| v.as_str());
            let profiles = agents::list_profiles(project_path)?;
            Ok(json!(profiles))
        }
        "agents:save" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let input = payload.get("input").cloned().unwrap_or_else(|| payload.clone());
            let id = payload.get("id").and_then(|v| v.as_str());
            let revision = payload.get("revision").and_then(|v| v.as_u64());
            let project_path = payload.get("projectPath").and_then(|v| v.as_str());
            let saved = agents::save_profile(&input, id, revision, project_path)?;
            Ok(json!(saved))
        }
        "agents:delete" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let id = payload.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let revision = payload.get("revision").and_then(|v| v.as_u64()).unwrap_or(1);
            let project_path = payload.get("projectPath").and_then(|v| v.as_str());
            let next = agents::remove_profile(id, revision, project_path)?;
            Ok(json!(next))
        }

        // Onboarding
        "onboarding:get" => {
            let mut current = settings::get_settings();
            let first_seen = current
                .get("onboarding")
                .and_then(|o| o.get("firstSeenAt"))
                .and_then(|v| v.as_str());
            if first_seen.is_none() {
                let now = Utc::now().to_rfc3339();
                current = settings::update_settings(&json!({
                    "onboarding": { "firstSeenAt": now }
                }))?;
            }
            let onboarding = current.get("onboarding").cloned().unwrap_or(Value::Null);
            Ok(json!({
                "state": onboarding,
                "version": app.package_info().version.to_string(),
                "channel": "stable"
            }))
        }
        "onboarding:finish" => {
            let status = arg_str(&args, 0).unwrap_or_else(|| "completed".to_string());
            if status != "completed" && status != "skipped" {
                return Err("Invalid onboarding status.".to_string());
            }
            let current = settings::get_settings();
            let now = Utc::now().to_rfc3339();
            let first_seen = current
                .get("onboarding")
                .and_then(|o| o.get("firstSeenAt"))
                .and_then(|v| v.as_str())
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            let updated = settings::update_settings(&json!({
                "onboarding": {
                    "status": status,
                    "firstSeenAt": first_seen,
                    "finishedAt": now
                }
            }))?;
            terminals::onboarding_stop(None);
            Ok(updated.get("onboarding").cloned().unwrap_or(Value::Null))
        }
        "onboarding:terminal-start" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let id = payload.get("id").and_then(|v| v.as_str()).unwrap_or("onboarding-1");
            let cols = payload
                .get("cols")
                .and_then(|v| v.as_u64())
                .map(|v| v as u16)
                .unwrap_or(96);
            let rows = payload
                .get("rows")
                .and_then(|v| v.as_u64())
                .map(|v| v as u16)
                .unwrap_or(26);
            terminals::onboarding_start(&app, id, cols, rows)
        }
        "onboarding:terminal-write" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let id = payload.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let data = payload.get("data").and_then(|v| v.as_str()).unwrap_or("");
            terminals::onboarding_write(id, data)?;
            Ok(Value::Null)
        }
        "onboarding:terminal-resize" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let id = payload.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let cols = payload
                .get("cols")
                .and_then(|v| v.as_u64())
                .map(|v| v as u16)
                .unwrap_or(96);
            let rows = payload
                .get("rows")
                .and_then(|v| v.as_u64())
                .map(|v| v as u16)
                .unwrap_or(26);
            terminals::onboarding_resize(id, cols, rows);
            Ok(Value::Null)
        }
        "onboarding:terminal-stop" => {
            let id = arg_str(&args, 0);
            terminals::onboarding_stop(id.as_deref());
            Ok(Value::Null)
        }

        // PTY shell sessions
        "create-shell-session" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let id = payload
                .get("id")
                .and_then(|v| v.as_str())
                .or_else(|| args.first().and_then(|v| v.as_str()))
                .ok_or_else(|| "Missing session id".to_string())?;
            let cwd = payload
                .get("cwd")
                .and_then(|v| v.as_str())
                .or_else(|| args.get(1).and_then(|v| v.as_str()));
            let initial_command = payload
                .get("initialCommand")
                .and_then(|v| v.as_str())
                .or_else(|| args.get(2).and_then(|v| v.as_str()));
            Ok(terminals::create_shell_session(
                &app,
                &state,
                id,
                cwd,
                initial_command,
                None,
                "shell",
            ))
        }
        "get-active-shell-sessions" => Ok(terminals::get_active_shell_sessions()),
        "write-to-shell" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let id = payload
                .get("id")
                .and_then(|v| v.as_str())
                .or_else(|| args.first().and_then(|v| v.as_str()))
                .unwrap_or("");
            let command = payload
                .get("command")
                .and_then(|v| v.as_str())
                .or_else(|| args.get(1).and_then(|v| v.as_str()))
                .unwrap_or("");
            Ok(terminals::write_to_shell_session(id, command))
        }
        "resize-shell-session" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let id = payload
                .get("id")
                .and_then(|v| v.as_str())
                .or_else(|| args.first().and_then(|v| v.as_str()))
                .unwrap_or("");
            let cols = payload
                .get("cols")
                .and_then(|v| v.as_u64())
                .or_else(|| args.get(1).and_then(|v| v.as_u64()))
                .map(|v| v as u16)
                .unwrap_or(80);
            let rows = payload
                .get("rows")
                .and_then(|v| v.as_u64())
                .or_else(|| args.get(2).and_then(|v| v.as_u64()))
                .map(|v| v as u16)
                .unwrap_or(24);
            terminals::resize_shell_session(id, cols, rows);
            Ok(Value::Null)
        }
        "get-shell-buffer" => {
            let id = arg_str(&args, 0).unwrap_or_default();
            Ok(terminals::get_shell_buffer_snapshot(&id))
        }
        "kill-shell-session" => {
            let id = arg_str(&args, 0).unwrap_or_default();
            Ok(terminals::kill_shell_session(&state, &id))
        }
        "configure-shell-agent" => {
            let first = args.first().cloned().unwrap_or_else(|| json!({}));
            let config: terminals::ShellAgentConfig =
                serde_json::from_value(first).map_err(|e| e.to_string())?;
            Ok(terminals::configure_shell_agent(&app, &state, config))
        }

        // Runtime session state & token usage
        "load-runtime-session" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            if project_path.trim().is_empty() {
                return Ok(json!({ "success": true, "session": null }));
            }
            match settings::load_runtime_session(&project_path) {
                Ok(session) => {
                    if let Some(ref s) = session {
                        state
                            .runtime_sessions_mirror
                            .lock()
                            .unwrap()
                            .insert(project_path.clone(), s.clone());
                    }
                    Ok(json!({ "success": true, "session": session }))
                }
                Err(err) => Ok(json!({ "success": false, "error": err })),
            }
        }
        "sync-runtime-sessions" => {
            let mut mirror = state.runtime_sessions_mirror.lock().unwrap();
            mirror.clear();
            if let Some(obj) = args.first().and_then(|v| v.as_object()) {
                for (project_path, session) in obj {
                    mirror.insert(project_path.clone(), session.clone());
                    let _ = settings::save_runtime_session(project_path, session);
                }
            }
            Ok(json!({ "success": true }))
        }
        "sync-active-project" => Ok(json!({ "success": true })),
        "get-project-token-usage" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            if project_path.trim().is_empty() {
                return Ok(Value::Null);
            }
            let res = tokio::task::spawn_blocking(move || tokens::get_project_usage(&project_path))
                .await
                .map_err(|e| e.to_string())?;
            Ok(res)
        }
        "reset-project-token-usage" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            if project_path.trim().is_empty() {
                return Ok(Value::Null);
            }
            let res = tokens::reset_project_usage(&project_path);
            let _ = app.emit("project-token-usage-updated", &res);
            Ok(res)
        }
        "runtime-command-response" => {
            if let Some(payload) = args.first() {
                if let Some(request_id) = payload.get("requestId").and_then(|v| v.as_str()) {
                    if let Some(tx) = state
                        .runtime_command_resolvers
                        .lock()
                        .unwrap()
                        .remove(request_id)
                    {
                        let success = payload
                            .get("success")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        if success {
                            let result = payload.get("result").cloned().unwrap_or(Value::Null);
                            let _ = tx.send(Ok(result));
                        } else {
                            let err = payload
                                .get("error")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Runtime command failed.")
                                .to_string();
                            let _ = tx.send(Err(err));
                        }
                    }
                }
            }
            Ok(Value::Null)
        }

        // Missions CRUD
        "missions:list" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            if project_path.trim().is_empty() {
                return Ok(json!([]));
            }
            Ok(json!(missions::list(&project_path, None)?))
        }
        "missions:get" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let project_path = payload
                .get("projectPath")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let mission_id = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            Ok(json!(missions::get(project_path, mission_id)?))
        }
        "missions:create" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let project_path = payload
                .get("projectPath")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let input = payload.get("input").cloned().unwrap_or_else(|| json!({}));
            let created = missions::create(project_path, &input, "user")?;
            emit_missions_changed(&app, project_path);
            Ok(json!(created))
        }
        "missions:update" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let project_path = payload
                .get("projectPath")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let mission_id = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let expected_revision = payload
                .get("expectedRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(1);
            let patch = payload.get("patch").cloned().unwrap_or_else(|| json!({}));
            let updated = missions::update(
                project_path,
                mission_id,
                expected_revision,
                &patch,
                "user",
            )?;
            emit_missions_changed(&app, project_path);
            Ok(json!(updated))
        }
        "missions:transition" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let project_path = payload
                .get("projectPath")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let mission_id = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let expected_revision = payload
                .get("expectedRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(1);
            let status = payload.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let updated = missions::transition(
                project_path,
                mission_id,
                status,
                expected_revision,
                "user",
            )?;
            emit_missions_changed(&app, project_path);
            terminals::dispatch_mission_if_running(project_path, &updated);
            Ok(json!(updated))
        }
        "missions:delete" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let project_path = payload
                .get("projectPath")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let mission_id = payload
                .get("missionId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let expected_revision = payload
                .get("expectedRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(1);
            let res = missions::delete(project_path, mission_id, expected_revision)?;
            emit_missions_changed(&app, project_path);
            Ok(res)
        }
        "missions:get-active" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            if project_path.trim().is_empty() {
                return Ok(Value::Null);
            }
            Ok(json!(missions::get_active(&project_path)?))
        }
        "missions:set-active" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            let project_path = payload
                .get("projectPath")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let mission_id = payload.get("missionId").and_then(|v| v.as_str());
            let active = missions::set_active(project_path, mission_id, "user")?;
            emit_missions_changed(&app, project_path);
            if let Some(ref m) = active {
                terminals::dispatch_mission_if_running(project_path, m);
            }
            Ok(json!(active))
        }

        // Settings: notifications, behavior, speech
        "notifications:get-config" => {
            let mut cfg = settings::get_settings();
            if let Some(obj) = cfg.as_object_mut() {
                obj.insert(
                    "channel".to_string(),
                    json!({ "supported": true, "reason": null }),
                );
            }
            Ok(cfg)
        }
        "notifications:set-config" => {
            let patch = args.first().cloned().unwrap_or_else(|| json!({}));
            match settings::update_settings(&patch) {
                Ok(updated) => Ok(json!({ "success": true, "settings": updated })),
                Err(err) => Ok(json!({ "success": false, "error": err })),
            }
        }
        "notifications:test" => Ok(json!({ "success": true })),
        "behavior:get-config" => Ok(settings::get_settings()),
        "behavior:set-config" => {
            let patch = args.first().cloned().unwrap_or_else(|| json!({}));
            match settings::update_settings(&patch) {
                Ok(updated) => {
                    let min_to_close = updated
                        .get("behavior")
                        .and_then(|b| b.get("minimizeToClose"))
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true);
                    *state.minimize_to_close.lock().unwrap() = min_to_close;
                    Ok(json!({ "success": true, "settings": updated }))
                }
                Err(err) => Ok(json!({ "success": false, "error": err })),
            }
        }
        "speech:get-config" => Ok(settings::get_settings()),
        "speech:set-config" => {
            let patch = args.first().cloned().unwrap_or_else(|| json!({}));
            match settings::update_settings(&patch) {
                Ok(updated) => Ok(json!({ "success": true, "settings": updated })),
                Err(err) => Ok(json!({ "success": false, "error": err })),
            }
        }
        "speech:get-model-status" => Ok(json!({ "state": "idle" })),
        // Project memory & knowledge graph
        "memory-list" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let filter_type = arg_str(&args, 1);
            let filter_tag = arg_str(&args, 2);
            let items = memory::list_memories(
                &project_path,
                filter_type.as_deref(),
                filter_tag.as_deref(),
            )?;
            Ok(serde_json::to_value(items).unwrap_or_else(|_| json!([])))
        }
        "memory-search" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let query = arg_str(&args, 1).unwrap_or_default();
            let filter_type = arg_str(&args, 2);
            let filter_tag = arg_str(&args, 3);
            let limit = args
                .get(4)
                .and_then(|v| v.as_u64())
                .unwrap_or(20) as usize;
            let hits = memory::search_memories(
                &project_path,
                &query,
                filter_type.as_deref(),
                filter_tag.as_deref(),
                limit,
            )?;
            Ok(serde_json::to_value(hits).unwrap_or_else(|_| json!([])))
        }
        "memory-read" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let slug = arg_str(&args, 1).unwrap_or_default();
            let note = memory::read_memory(&project_path, &slug)?;
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-write" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let payload = args.get(1).cloned().unwrap_or_else(|| json!({}));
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
                .get("memoryType")
                .or_else(|| payload.get("type"))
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
            let author = payload
                .get("author")
                .and_then(|v| v.as_str())
                .map(ToString::to_string)
                .or_else(|| Some("human".to_string()));
            let note = memory::write_memory(
                &project_path,
                memory::WriteMemoryInput {
                    slug,
                    title,
                    memory_type,
                    tags,
                    links,
                    content,
                    author,
                },
            )?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": note.slug }),
            );
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-append" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let slug = arg_str(&args, 1).unwrap_or_default();
            let content = arg_str(&args, 2).unwrap_or_default();
            let note = memory::append_memory(&project_path, &slug, &content, Some("human"))?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": note.slug }),
            );
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-link" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let from_slug = arg_str(&args, 1).unwrap_or_default();
            let to_slug = arg_str(&args, 2).unwrap_or_default();
            let note = memory::link_memory(&project_path, &from_slug, &to_slug, Some("human"))?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": note.slug }),
            );
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-delete" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let slug = arg_str(&args, 1).unwrap_or_default();
            let res = memory::delete_memory(&project_path, &slug)?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": slug }),
            );
            Ok(res)
        }
        "memory-graph" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let graph = memory::get_memory_graph(&project_path)?;
            Ok(serde_json::to_value(graph).unwrap_or(Value::Null))
        }
        "memory-handoff" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            let payload = args.get(1).cloned().unwrap_or_else(|| json!({}));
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
                &project_path,
                summary,
                next_steps,
                files,
                links,
                Some("human"),
            )?;
            let _ = app.emit(
                "memory-updated",
                json!({ "projectPath": project_path, "slug": note.slug }),
            );
            Ok(serde_json::to_value(note).unwrap_or(Value::Null))
        }
        "memory-open-folder" => {
            let project_path = arg_str(&args, 0).unwrap_or_default();
            memory::open_memory_folder(&project_path)
        }

        "speech:load-model" => Ok(json!({ "success": true, "status": { "state": "ready" } })),
        "speech:transcribe" => Ok(json!({ "success": true, "text": "" })),

        other => Err(format!("Unknown IPC channel: {}", other)),
    }
}

fn emit_missions_changed(app: &AppHandle, project_path: &str) {
    let _ = app.emit(
        "missions:changed",
        json!({ "projectPath": project_path }),
    );
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "Show Terminus", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Close Terminus", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Terminus")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            "quit" => {
                let state = app.state::<AppState>();
                *state.is_quitting.lock().unwrap() = true;
                terminals::kill_all_shells(&state);
                terminals::onboarding_stop(None);
                android::stop_all_routes();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    let _ = builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::default();
    let initial_settings = settings::get_settings();
    let min_to_close = initial_settings
        .get("behavior")
        .and_then(|b| b.get("minimizeToClose"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    *app_state.minimize_to_close.lock().unwrap() = min_to_close;

    tauri::Builder::default()
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![ipc_invoke])
        .setup(|app| {
            let handle = app.handle().clone();
            let state = app.state::<AppState>();

            // Install CLI shims & skill files into %APPDATA%/terminus/harness
            agents::install_harness_assets();

            // Start the local runtime HTTP server used by the `terminus` CLI
            let bridge_handle = handle.clone();
            let bridge_state = state.inner().clone();
            tauri::async_runtime::spawn(async move {
                let _ = runtime_bridge::start_server(bridge_handle, bridge_state).await;
            });

            let _ = setup_tray(&handle);

            // Periodic token usage sync every 25 seconds
            let token_handle = handle.clone();
            let token_state = state.inner().clone();
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(std::time::Duration::from_secs(25));
                loop {
                    interval.tick().await;
                    let project_paths: Vec<String> = token_state
                        .runtime_sessions_mirror
                        .lock()
                        .map(|m| m.keys().cloned().collect())
                        .unwrap_or_default();
                    for dir in project_paths {
                        let handle_clone = token_handle.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            let summary = tokens::get_project_usage(&dir);
                            let _ = handle_clone.emit("project-token-usage-updated", summary);
                        })
                        .await;
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                let minimize = *state.minimize_to_close.lock().unwrap();
                let quitting = *state.is_quitting.lock().unwrap();
                if !quitting && minimize {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    terminals::kill_all_shells(&state);
                    terminals::onboarding_stop(None);
                    android::stop_all_routes();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Error while running Terminus Tauri application");
}
