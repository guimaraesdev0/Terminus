use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidDevice {
    pub serial: String,
    pub state: String,
    pub model: Option<String>,
    pub product: Option<String>,
    pub device: Option<String>,
    pub transport_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidUiNode {
    pub index: usize,
    pub text: String,
    pub description: String,
    pub resource_id: String,
    pub class_name: String,
    pub package: String,
    pub clickable: bool,
    pub enabled: bool,
    pub focused: bool,
    pub checked: Option<bool>,
    pub scrollable: bool,
    pub password: bool,
    pub bounds: Value,
    pub center: (i32, i32),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LatLng {
    pub lat: f64,
    pub lng: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt: Option<f64>,
}

static LAST_FIX: LazyLock<Mutex<HashMap<String, Value>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static ROUTES: LazyLock<Mutex<HashMap<String, Value>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn resolve_adb_path() -> Result<PathBuf, String> {
    let exe = if cfg!(windows) { "adb.exe" } else { "adb" };
    let mut candidates = Vec::new();

    for var in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
        if let Ok(root) = std::env::var(var) {
            if !root.is_empty() {
                candidates.push(PathBuf::from(root).join("platform-tools").join(exe));
            }
        }
    }

    if cfg!(windows) {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(local)
                    .join("Android")
                    .join("Sdk")
                    .join("platform-tools")
                    .join(exe),
            );
        }
    } else if let Some(home) = dirs::home_dir() {
        candidates.push(
            home.join("Library")
                .join("Android")
                .join("sdk")
                .join("platform-tools")
                .join(exe),
        );
        candidates.push(
            home.join("Android")
                .join("Sdk")
                .join("platform-tools")
                .join(exe),
        );
    }

    if let Ok(path_var) = std::env::var("PATH") {
        let sep = if cfg!(windows) { ';' } else { ':' };
        for dir in path_var.split(sep).filter(|s| !s.is_empty()) {
            candidates.push(PathBuf::from(dir).join(exe));
        }
    }

    for candidate in candidates {
        if candidate.exists() {
            return Ok(candidate);
        }
    }

    Err("adb was not found. Install Android SDK platform-tools or set ANDROID_HOME.".to_string())
}

fn adb_bytes(args: &[String]) -> Result<Vec<u8>, String> {
    let adb_path = resolve_adb_path()?;
    let mut cmd = Command::new(adb_path);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let output = cmd.output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("adb command failed: {}", stderr));
    }
    Ok(output.stdout)
}

fn adb_text(args: &[String]) -> Result<String, String> {
    let bytes = adb_bytes(args)?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

fn device_args(serial: &str, rest: &[&str]) -> Vec<String> {
    let mut out = vec!["-s".to_string(), serial.to_string()];
    out.extend(rest.iter().map(|s| s.to_string()));
    out
}


pub fn list_devices() -> Result<Vec<AndroidDevice>, String> {
    let output = adb_text(&["devices".to_string(), "-l".to_string()])?;
    let mut devices = Vec::new();
    for line in output.lines().skip(1) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 2 {
            continue;
        }
        let serial = parts[0].to_string();
        let state = parts[1].to_string();
        let mut props = HashMap::new();
        for p in &parts[2..] {
            if let Some((k, v)) = p.split_once(':') {
                props.insert(k, v);
            }
        }
        devices.push(AndroidDevice {
            serial,
            state,
            model: props.get("model").map(|m| m.replace('_', " ")),
            product: props.get("product").map(|s| s.to_string()),
            device: props.get("device").map(|s| s.to_string()),
            transport_id: props.get("transport_id").map(|s| s.to_string()),
        });
    }
    Ok(devices)
}

pub fn assert_device_online(serial: &str) -> Result<(), String> {
    let devices = list_devices()?;
    let Some(found) = devices.iter().find(|d| d.serial == serial) else {
        return Err(format!("Android device not connected: {}", serial));
    };
    if found.state != "device" {
        return Err(format!("Android device {} is {}.", serial, found.state));
    }
    Ok(())
}

pub fn shell(serial: &str, command: &str) -> Result<String, String> {
    adb_text(&device_args(serial, &["shell", command]))
}

pub fn screencap(serial: &str) -> Result<Vec<u8>, String> {
    let png = adb_bytes(&device_args(serial, &["exec-out", "screencap", "-p"]))?;
    if png.len() < 24 || &png[0..8] != b"\x89PNG\r\n\x1a\n" {
        return Err("Device returned an invalid screenshot.".to_string());
    }
    Ok(png)
}

pub fn png_size(png: &[u8]) -> (u32, u32) {
    if png.len() < 24 {
        return (1080, 2400);
    }
    let width = u32::from_be_bytes([png[16], png[17], png[18], png[19]]);
    let height = u32::from_be_bytes([png[20], png[21], png[22], png[23]]);
    (width, height)
}

pub fn screencap_base64(serial: &str) -> Result<Value, String> {
    let png = screencap(serial)?;
    let (width, height) = png_size(&png);
    let b64 = base64::engine::general_purpose::STANDARD.encode(&png);
    Ok(json!({
        "success": true,
        "base64": b64,
        "width": width,
        "height": height
    }))
}

pub fn tap(serial: &str, x: f64, y: f64) -> Result<(), String> {
    shell(serial, &format!("input tap {} {}", x.round() as i32, y.round() as i32))?;
    Ok(())
}

pub fn swipe(
    serial: &str,
    x1: f64,
    y1: f64,
    x2: f64,
    y2: f64,
    duration_ms: u32,
) -> Result<(), String> {
    shell(
        serial,
        &format!(
            "input swipe {} {} {} {} {}",
            x1.round() as i32,
            y1.round() as i32,
            x2.round() as i32,
            y2.round() as i32,
            duration_ms
        ),
    )?;
    Ok(())
}

pub fn long_press(serial: &str, x: f64, y: f64) -> Result<(), String> {
    swipe(serial, x, y, x, y, 800)
}

pub fn press_key(serial: &str, key: &str) -> Result<(), String> {
    let code = match key.to_lowercase().as_str() {
        "back" => "KEYCODE_BACK",
        "home" => "KEYCODE_HOME",
        "recents" => "KEYCODE_APP_SWITCH",
        "enter" => "KEYCODE_ENTER",
        "tab" => "KEYCODE_TAB",
        "delete" | "backspace" => "KEYCODE_DEL",
        "escape" => "KEYCODE_ESCAPE",
        "power" => "KEYCODE_POWER",
        "menu" => "KEYCODE_MENU",
        "search" => "KEYCODE_SEARCH",
        "volume-up" => "KEYCODE_VOLUME_UP",
        "volume-down" => "KEYCODE_VOLUME_DOWN",
        "up" => "KEYCODE_DPAD_UP",
        "down" => "KEYCODE_DPAD_DOWN",
        "left" => "KEYCODE_DPAD_LEFT",
        "right" => "KEYCODE_DPAD_RIGHT",
        "wakeup" => "KEYCODE_WAKEUP",
        "sleep" => "KEYCODE_SLEEP",
        _ if key.starts_with("KEYCODE_") || key.chars().all(|c| c.is_ascii_digit()) => key,
        _ => return Err(format!("Unknown key: {}", key)),
    };
    shell(serial, &format!("input keyevent {}", code))?;
    Ok(())
}

pub fn type_text(serial: &str, text: &str) -> Result<(), String> {
    if text.contains('"') {
        return Err("adb input text cannot type double quotes (\").".to_string());
    }
    let lines: Vec<&str> = text.split('\n').collect();
    for (idx, line) in lines.iter().enumerate() {
        if !line.is_empty() {
            let escaped = line.replace(' ', "%s");
            shell(serial, &format!("input text {}", escaped))?;
        }
        if idx + 1 < lines.len() {
            press_key(serial, "enter")?;
        }
    }
    Ok(())
}

pub fn current_app(serial: &str) -> Value {
    let Ok(output) = shell(serial, "dumpsys activity activities") else {
        return json!({ "package": null, "activity": null });
    };
    for line in output.lines() {
        if line.contains("mResumedActivity")
            || line.contains("topResumedActivity")
            || line.contains("ResumedActivity:")
        {
            for token in line.split_whitespace() {
                if let Some((pkg, act)) = token.split_once('/') {
                    if pkg.contains('.') {
                        let clean_act = act.trim_end_matches('}');
                        let full_act = if clean_act.starts_with('.') {
                            format!("{}{}", pkg, clean_act)
                        } else {
                            clean_act.to_string()
                        };
                        return json!({ "package": pkg, "activity": full_act });
                    }
                }
            }
        }
    }
    json!({ "package": null, "activity": null })
}

pub fn list_packages(serial: &str, include_system: bool) -> Result<Vec<String>, String> {
    let cmd = if include_system {
        "pm list packages"
    } else {
        "pm list packages -3"
    };
    let output = shell(serial, cmd)?;
    let mut pkgs: Vec<String> = output
        .lines()
        .map(|l| l.trim().trim_start_matches("package:").to_string())
        .filter(|s| !s.is_empty())
        .collect();
    pkgs.sort();
    Ok(pkgs)
}

pub fn launch_app(serial: &str, package: &str) -> Result<(), String> {
    shell(
        serial,
        &format!("monkey -p {} -c android.intent.category.LAUNCHER 1", package),
    )?;
    Ok(())
}

pub fn stop_app(serial: &str, package: &str) -> Result<(), String> {
    shell(serial, &format!("am force-stop {}", package))?;
    Ok(())
}

pub fn open_url(serial: &str, url: &str) -> Result<(), String> {
    shell(
        serial,
        &format!(
            "am start -a android.intent.action.VIEW -d '{}'",
            url.replace('\'', "'\\''")
        ),
    )?;
    Ok(())
}

pub fn install_apk(serial: &str, apk_path: &Path) -> Result<String, String> {
    if !apk_path.exists() {
        return Err(format!("APK not found: {}", apk_path.display()));
    }
    adb_text(&device_args(
        serial,
        &["install", "-r", &apk_path.to_string_lossy()],
    ))
}

pub fn logcat(serial: &str, lines: usize, priority: Option<&str>) -> Result<String, String> {
    let count = lines.clamp(1, 5000);
    let args = if let Some(p) = priority {
        let p_char = p.chars().next().unwrap_or('I').to_ascii_uppercase();
        device_args(serial, &["logcat", "-d", &format!("*:{}", p_char)])
    } else {
        device_args(serial, &["logcat", "-d", "-t", &count.to_string()])
    };
    let output = adb_text(&args)?;
    let collected: Vec<&str> = output.lines().filter(|l| !l.is_empty()).collect();
    let start = collected.len().saturating_sub(count);
    Ok(collected[start..].join("\n"))
}

pub fn dump_ui(serial: &str) -> Result<Vec<Value>, String> {
    let xml = adb_text(&device_args(serial, &["exec-out", "uiautomator", "dump", "/dev/tty"]))
        .unwrap_or_default();
    let mut elements = Vec::new();
    for segment in xml.split("<node ").skip(1) {
        let Some(end) = segment.find('>') else {
            continue;
        };
        let attrs_raw = &segment[..end];
        let extract = |name: &str| -> String {
            let pat = format!("{}=\"", name);
            let Some(start) = attrs_raw.find(&pat) else {
                return String::new();
            };
            let rest = &attrs_raw[start + pat.len()..];
            let Some(close) = rest.find('"') else {
                return String::new();
            };
            rest[..close]
                .replace("&quot;", "\"")
                .replace("&apos;", "'")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&amp;", "&")
        };

        let bounds_str = extract("bounds");
        let coords: Vec<i32> = bounds_str
            .split(|c: char| !c.is_ascii_digit() && c != '-')
            .filter(|s| !s.is_empty())
            .filter_map(|s| s.parse::<i32>().ok())
            .collect();
        if coords.len() != 4 {
            continue;
        }
        let (left, top, right, bottom) = (coords[0], coords[1], coords[2], coords[3]);
        if right <= left || bottom <= top {
            continue;
        }

        let text = extract("text");
        let description = extract("content-desc");
        let resource_id = extract("resource-id");
        let clickable = extract("clickable") == "true" || extract("long-clickable") == "true";
        let scrollable = extract("scrollable") == "true";
        if text.is_empty()
            && description.is_empty()
            && resource_id.is_empty()
            && !clickable
            && !scrollable
        {
            continue;
        }

        let index = elements.len();
        elements.push(json!({
            "index": index,
            "text": text,
            "description": description,
            "resourceId": resource_id,
            "className": extract("class"),
            "package": extract("package"),
            "clickable": clickable,
            "enabled": extract("enabled") != "false",
            "focused": extract("focused") == "true",
            "checked": if extract("checkable") == "true" { Value::Bool(extract("checked") == "true") } else { Value::Null },
            "scrollable": scrollable,
            "password": extract("password") == "true",
            "bounds": { "left": left, "top": top, "right": right, "bottom": bottom },
            "center": { "x": (left + right) / 2, "y": (top + bottom) / 2 }
        }));
    }
    Ok(elements)
}

pub fn set_location(serial: &str, lat: f64, lng: f64, alt: Option<f64>) -> Result<Value, String> {
    let mut args = vec![
        "-s".to_string(),
        serial.to_string(),
        "emu".to_string(),
        "geo".to_string(),
        "fix".to_string(),
        format!("{:.7}", lng),
        format!("{:.7}", lat),
    ];
    if let Some(a) = alt {
        args.push(format!("{:.1}", a));
    }
    adb_text(&args)?;
    let fix = json!({
        "lat": lat,
        "lng": lng,
        "alt": alt,
        "at": Utc::now().to_rfc3339()
    });
    LAST_FIX
        .lock()
        .unwrap()
        .insert(serial.to_string(), fix.clone());
    Ok(fix)
}

pub fn get_last_fix(serial: &str) -> Value {
    LAST_FIX
        .lock()
        .unwrap()
        .get(serial)
        .cloned()
        .unwrap_or(Value::Null)
}

pub fn route_status(serial: &str) -> Value {
    ROUTES
        .lock()
        .unwrap()
        .get(serial)
        .cloned()
        .unwrap_or(Value::Null)
}

pub fn stop_route(serial: &str) -> Value {
    ROUTES
        .lock()
        .unwrap()
        .remove(serial)
        .unwrap_or(Value::Null)
}

pub fn stop_all_routes() {
    ROUTES.lock().unwrap().clear();
}
