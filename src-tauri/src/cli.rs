use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Read};
use std::path::PathBuf;

const HELP: &str = r#"terminus - control the Terminus canvas from a Terminus terminal

Context
  terminus whoami                         this node, role, project and connected nodes
  terminus graph                          nodes this terminal may control (directed edges)
  terminus skill                          print the full agent guide (SKILL.md)

Terminals
  terminus terminal open [--name N] [--command CMD] [--role shell|worker|orchestrator] [--provider CLI] [--agent PROFILE_ID]
  terminus agent list|get <profileId>
  terminus terminal read <panelId> [--tail N] [--raw] [--json]   default tail 80; --tail 0 prints the full buffer
  terminus terminal write <panelId> <text...> [--no-enter] [--stdin]
  terminus terminal key <panelId> <key...>
  terminus panel close <panelId>

Notepads (shared notes / plans / to-do list)
  terminus notepad list
  terminus notepad read <notepadId> [--tail N] [--raw] [--json]
  terminus notepad write <notepadId> <text...> [--stdin]
  terminus notepad append <notepadId> <text...> [--stdin]
  terminus notepad open [--name N] [--content C]
  terminus notepad update <notepadId> [--name N]
  terminus notepad connect <notepadId> [--target NODE_ID]
  terminus notepad disconnect <notepadId> [--target NODE_ID]
  terminus notepad close <notepadId>

Browsers
  terminus browser open [url] [--name N] [--provider chromium] [--width PX] [--height PX] [--proxy RULES|system|direct] [--user-agent UA]
  terminus browser list
  terminus browser update <panelId> [--url U] [--name N]
  terminus browser config <panelId> [--width PX] [--height PX] [--proxy RULES|system|direct] [--proxy-bypass RULES] [--user-agent UA|--default-user-agent]
  terminus browser home <panelId>
  terminus browser snapshot <panelId> [--max-text N] [--max-elements N]
  terminus browser element|click|hover|focus <panelId> (<index>|--index N|--selector CSS)
  terminus browser type <panelId> (<index>|--selector CSS) --text T [--clear]
  terminus browser select <panelId> (<index>|--selector CSS) --value V
  terminus browser eval <panelId> <expression...> [--stdin]
  terminus browser wait <panelId> [--selector CSS] [--url U] [--expression JS] [--timeout MS] [--poll MS]
  terminus browser navigate <panelId> <url>
  terminus browser url|title|reload|back|forward|screenshot <panelId>
  terminus browser console <panelId> [--limit N]
  terminus browser network <panelId> [--limit N] [--filter TEXT] [--failed] [--clear]
  terminus browser request <panelId> <requestId> [--no-body]

Android (adb devices on this machine)
  terminus android devices
  terminus android open <serial> [--name N]
  terminus android info|app|screenshot <panelId>
  terminus android ui <panelId> [--limit N]
  terminus android tap <panelId> (<x> <y> | <index> | --text T | --id RES_ID) [--long]
  terminus android swipe <panelId> (up|down|left|right | <x1> <y1> <x2> <y2>) [--duration MS]
  terminus android type <panelId> <text...> [--into <index>|--into-text T|--into-id ID] [--clear] [--submit] [--stdin]
  terminus android key <panelId> <key...>
  terminus android apps <panelId> [--system]
  terminus android launch|stop <panelId> <package>
  terminus android url <panelId> <url>
  terminus android install <panelId> <apk>
  terminus android logcat <panelId> [--lines N] [--priority E|W|I|D] [--filter TEXT]
  terminus android shell <panelId> <command...>
  terminus android location <panelId> [<lat,lng> [--alt M]]

Missions (orchestrator only)
  terminus mission list [--status S]
  terminus mission get <missionId>
  terminus mission active
  terminus mission set-active <missionId|none>
  terminus mission create --title T --objective O [--criteria C]... [--priority P]
  terminus mission update <missionId> --rev N [--title T] [--objective O] [--criteria C]... [--priority P]
  terminus mission transition <missionId> <status> --rev N
  terminus mission task-create <missionId> --rev N --title T --instructions I [--assign NODE] [--depends TASK]...
  terminus mission task-update <missionId> <taskId> --rev N [--status S] [--evidence E]... [--assign NODE|none]
  terminus mission report <missionId> --rev N --outcome completed|failed|blocked --summary S [--evidence E]...

Memory (project long-term knowledge graph)
  terminus memory list [--type T] [--tag TAG]
  terminus memory search <query...> [--type T] [--tag TAG] [--limit N]
  terminus memory read <slug> [--raw]
  terminus memory write <slug> [--title T] [--type architecture|decision|bug|pattern|handoff|note] [--tags a,b] [--links x,y] (<text...> | --stdin)
  terminus memory append <slug> (<text...> | --stdin)
  terminus memory link <fromSlug> --to <toSlug>
  terminus memory delete <slug>
  terminus memory graph
  terminus memory handoff --summary S [--next N] [--files f1,f2] [--links a,b]

Output is JSON unless noted. Errors go to stderr with exit code 1."#;

struct ParsedArgs {
    positionals: Vec<String>,
    flags: HashMap<String, Vec<String>>,
}

impl ParsedArgs {
    fn flag(&self, name: &str) -> Option<&str> {
        self.flags.get(name).and_then(|v| v.last()).map(String::as_str)
    }

    fn flag_list(&self, name: &str) -> Vec<String> {
        self.flags.get(name).cloned().unwrap_or_default()
    }

    fn has_flag(&self, name: &str) -> bool {
        self.flag(name) == Some("true")
    }

    fn int_flag(&self, name: &str) -> Result<Option<i64>, String> {
        let Some(v) = self.flag(name) else {
            return Ok(None);
        };
        v.parse::<i64>()
            .map(Some)
            .map_err(|_| format!("--{} must be an integer", name))
    }

    fn require_arg(&self, index: usize, name: &str) -> Result<String, String> {
        self.positionals
            .get(index)
            .cloned()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("Missing <{}>", name))
    }

    fn text_arg(&self, from: usize, name: &str) -> Result<String, String> {
        if self.has_flag("stdin") {
            let mut s = String::new();
            let _ = io::stdin().read_to_string(&mut s);
            return Ok(s.trim_end_matches(&['\r', '\n'][..]).to_string());
        }
        let joined = if from < self.positionals.len() {
            self.positionals[from..].join(" ")
        } else {
            String::new()
        };
        if joined.is_empty() {
            return Err(format!("Missing <{}> (or pass --stdin)", name));
        }
        Ok(joined)
    }
}

fn parse_args(argv: &[String]) -> Result<ParsedArgs, String> {
    let bool_flags: HashSet<&str> = [
        "clear",
        "no-enter",
        "raw",
        "json",
        "stdin",
        "help",
        "failed",
        "no-body",
        "long",
        "submit",
        "system",
        "loop",
        "roads",
        "default-user-agent",
    ]
    .into_iter()
    .collect();

    let mut positionals = Vec::new();
    let mut flags: HashMap<String, Vec<String>> = HashMap::new();
    let mut idx = 0;
    while idx < argv.len() {
        let arg = &argv[idx];
        if arg == "--" {
            positionals.extend(argv[idx + 1..].iter().cloned());
            break;
        }
        if let Some(body) = arg.strip_prefix("--") {
            let (name, value) = if let Some((n, v)) = body.split_once('=') {
                (n.to_string(), v.to_string())
            } else if bool_flags.contains(body) {
                (body.to_string(), "true".to_string())
            } else {
                idx += 1;
                if idx >= argv.len() {
                    return Err(format!("Missing value for --{}", body));
                }
                (body.to_string(), argv[idx].clone())
            };
            flags.entry(name).or_default().push(value);
            idx += 1;
            continue;
        }
        positionals.push(arg.clone());
        idx += 1;
    }

    Ok(ParsedArgs { positionals, flags })
}

fn call_bridge(action: &str, payload: Value) -> Result<Value, String> {
    let bridge_url = std::env::var("TERMINUS_BRIDGE_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let session = std::env::var("TERMINUS_SESSION")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let (Some(url), Some(token)) = (bridge_url, session) else {
        return Err(
            "Not running inside a Terminus terminal (TERMINUS_BRIDGE_URL / TERMINUS_SESSION are not set). Run this command from a terminal opened on the Terminus canvas."
                .to_string(),
        );
    };

    let endpoint = format!("{}/runtime", url);
    let resp = ureq::post(&endpoint)
        .set("Content-Type", "application/json")
        .set("x-terminus-runtime-token", &token)
        .send_json(json!({
            "action": action,
            "payload": payload
        }));

    match resp {
        Ok(r) => {
            let data: Value = r.into_json().map_err(|e| e.to_string())?;
            if data.get("ok").and_then(|v| v.as_bool()) == Some(true) {
                Ok(data.get("result").cloned().unwrap_or(Value::Null))
            } else {
                Err(data
                    .get("error")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Runtime bridge request failed")
                    .to_string())
            }
        }
        Err(ureq::Error::Status(401, _)) => Err(
            "Terminus rejected this terminal session (expired or revoked). Restart the agent from the canvas."
                .to_string(),
        ),
        Err(ureq::Error::Status(code, r)) => {
            let data: Value = r.into_json().unwrap_or_else(|_| json!({}));
            Err(data
                .get("error")
                .and_then(|v| v.as_str())
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("Runtime bridge request failed: {} (HTTP {})", action, code)))
        }
        Err(err) => Err(format!(
            "Cannot reach the Terminus app at {} ({}). Is Terminus still running?",
            url, err
        )),
    }
}

fn print_json(value: &Value) {
    println!(
        "{}",
        serde_json::to_string_pretty(value).unwrap_or_else(|_| "null".to_string())
    );
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if let Some(&next) = chars.peek() {
                if next == '[' {
                    let _ = chars.next();
                    while let Some(ch) = chars.next() {
                        if ('@'..='~').contains(&ch) {
                            break;
                        }
                    }
                    continue;
                } else if next == ']' {
                    let _ = chars.next();
                    while let Some(ch) = chars.next() {
                        if ch == '\x07' {
                            break;
                        }
                    }
                    continue;
                }
            }
            continue;
        }
        if c != '\r' {
            out.push(c);
        }
    }
    out
}

pub fn run_cli() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    if let Err(err) = execute_cli(&argv) {
        eprintln!("terminus: {}", err);
        std::process::exit(1);
    }
}

fn execute_cli(argv: &[String]) -> Result<(), String> {
    let parsed = parse_args(argv)?;
    let cmd = parsed.positionals.first().map(String::as_str).unwrap_or("");
    if cmd.is_empty() || cmd == "help" || parsed.has_flag("help") {
        println!("{}", HELP);
        return Ok(());
    }

    match cmd {
        "whoami" => {
            let mut res = call_bridge("whoami", json!({}))?;
            if let Some(obj) = res.as_object_mut() {
                obj.insert(
                    "environment".to_string(),
                    json!({
                        "bridgeUrl": std::env::var("TERMINUS_BRIDGE_URL").ok(),
                        "session": std::env::var("TERMINUS_SESSION").ok(),
                        "nodeId": std::env::var("TERMINUS_NODE_ID").ok(),
                        "projectPath": std::env::var("TERMINUS_PROJECT_PATH").ok(),
                        "role": std::env::var("TERMINUS_ROLE").ok()
                    }),
                );
            }
            print_json(&res);
        }
        "graph" => print_json(&call_bridge("list-panels", json!({}))?),
        "skill" => {
            let candidates = [
                std::env::var("TERMINUS_SKILL_PATH").ok().map(PathBuf::from),
                Some(PathBuf::from("skill/terminus/SKILL.md")),
            ];
            for cand in candidates.into_iter().flatten() {
                if cand.exists() {
                    if let Ok(text) = fs::read_to_string(cand) {
                        print!("{}", text);
                        return Ok(());
                    }
                }
            }
            return Err("SKILL.md not found next to the terminus CLI.".to_string());
        }
        "agent" => {
            let sub = parsed.positionals.get(1).map(String::as_str).unwrap_or("");
            match sub {
                "list" => print_json(&call_bridge("agent-profile-list", json!({}))?),
                "get" => {
                    let id = parsed.require_arg(2, "profileId")?;
                    print_json(&call_bridge("agent-profile-get", json!({ "profileId": id }))?);
                }
                _ => return Err("Usage: terminus agent list | terminus agent get <profileId>".to_string()),
            }
        }
        "panel" => {
            if parsed.positionals.get(1).map(String::as_str) != Some("close") {
                return Err("Usage: terminus panel close <panelId>".to_string());
            }
            let id = parsed.require_arg(2, "panelId")?;
            print_json(&call_bridge("close-panel", json!({ "panelId": id }))?);
        }
        "terminal" => {
            let sub = parsed.positionals.get(1).map(String::as_str).unwrap_or("");
            match sub {
                "open" => print_json(&call_bridge(
                    "create-terminal",
                    json!({
                        "name": parsed.flag("name"),
                        "initialCommand": parsed.flag("command"),
                        "role": parsed.flag("role"),
                        "provider": parsed.flag("provider"),
                        "profileId": parsed.flag("agent")
                    }),
                )?),
                "read" => {
                    let panel_id = parsed.require_arg(2, "panelId")?;
                    let res = call_bridge("read-terminal", json!({ "panelId": panel_id }))?;
                    let raw = res.get("text").and_then(|v| v.as_str()).unwrap_or("");
                    let mut text = if parsed.has_flag("raw") {
                        raw.to_string()
                    } else {
                        strip_ansi(raw)
                    };
                    let tail = parsed.int_flag("tail")?.unwrap_or(80);
                    if tail > 0 {
                        let lines: Vec<&str> = text.trim_end().lines().collect();
                        let start = lines.len().saturating_sub(tail as usize);
                        text = lines[start..].join("\n");
                    }
                    if parsed.has_flag("json") {
                        print_json(&json!({
                            "panelId": panel_id,
                            "running": res.get("running"),
                            "text": text
                        }));
                    } else {
                        println!("{}", text);
                    }
                }
                "write" => {
                    let panel_id = parsed.require_arg(2, "panelId")?;
                    let input = parsed.text_arg(3, "text")?;
                    print_json(&call_bridge(
                        "write-terminal",
                        json!({
                            "panelId": panel_id,
                            "input": input,
                            "appendNewline": !parsed.has_flag("no-enter")
                        }),
                    )?);
                }
                "key" => {
                    let panel_id = parsed.require_arg(2, "panelId")?;
                    let keys = &parsed.positionals[3..];
                    if keys.is_empty() {
                        return Err("Missing <key>".to_string());
                    }
                    let mut seq = String::new();
                    for k in keys {
                        let s = match k.to_lowercase().as_str() {
                            "enter" => "\r",
                            "tab" => "\t",
                            "esc" | "escape" => "\x1b",
                            "backspace" => "\x7f",
                            "up" => "\x1b[A",
                            "down" => "\x1b[B",
                            "right" => "\x1b[C",
                            "left" => "\x1b[D",
                            "ctrl-c" => "\x03",
                            "ctrl-d" => "\x04",
                            "ctrl-l" => "\x0c",
                            "ctrl-u" => "\x15",
                            _ => return Err(format!("Unknown key: {}", k)),
                        };
                        seq.push_str(s);
                    }
                    print_json(&call_bridge(
                        "write-terminal",
                        json!({
                            "panelId": panel_id,
                            "input": seq,
                            "appendNewline": false
                        }),
                    )?);
                }
                _ => return Err(format!("Unknown terminal command: {}", sub)),
            }
        }
        "notepad" => {
            let sub = parsed.positionals.get(1).map(String::as_str).unwrap_or("");
            match sub {
                "list" => print_json(&call_bridge("notepad-list", json!({}))?),
                "read" => {
                    let id = parsed.require_arg(2, "notepadId")?;
                    let res = call_bridge(
                        "notepad-read",
                        json!({ "panelId": id, "tail": parsed.int_flag("tail")? }),
                    )?;
                    if parsed.has_flag("raw") {
                        println!(
                            "{}",
                            res.get("content").and_then(|v| v.as_str()).unwrap_or("")
                        );
                    } else {
                        print_json(&res);
                    }
                }
                "write" | "append" => {
                    let id = parsed.require_arg(2, "notepadId")?;
                    let content = parsed.text_arg(3, "text")?;
                    let act = if sub == "write" {
                        "notepad-write"
                    } else {
                        "notepad-append"
                    };
                    print_json(&call_bridge(act, json!({ "panelId": id, "content": content }))?);
                }
                "open" => print_json(&call_bridge(
                    "notepad-create",
                    json!({
                        "name": parsed.flag("name"),
                        "content": parsed.flag("content").unwrap_or("")
                    }),
                )?),
                "update" => {
                    let id = parsed.require_arg(2, "notepadId")?;
                    print_json(&call_bridge(
                        "notepad-update",
                        json!({ "panelId": id, "name": parsed.flag("name") }),
                    )?);
                }
                "connect" | "disconnect" => {
                    let id = parsed.require_arg(2, "notepadId")?;
                    let act = if sub == "connect" {
                        "notepad-connect"
                    } else {
                        "notepad-disconnect"
                    };
                    print_json(&call_bridge(
                        act,
                        json!({ "notepadId": id, "targetNodeId": parsed.flag("target") }),
                    )?);
                }
                "close" => {
                    let id = parsed.require_arg(2, "notepadId")?;
                    print_json(&call_bridge("close-panel", json!({ "panelId": id }))?);
                }
                _ => return Err(format!("Unknown notepad command: {}", sub)),
            }
        }
        "browser" => {
            let sub = parsed.positionals.get(1).map(String::as_str).unwrap_or("");
            match sub {
                "open" => print_json(&call_bridge(
                    "create-browser",
                    json!({
                        "target": parsed.positionals.get(2),
                        "name": parsed.flag("name")
                    }),
                )?),
                "list" => print_json(&call_bridge("browser-list", json!({}))?),
                "update" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        "update-browser",
                        json!({
                            "panelId": id,
                            "target": parsed.flag("url"),
                            "name": parsed.flag("name")
                        }),
                    )?);
                }
                "home" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        "browser-navigate",
                        json!({ "panelId": id, "url": "terminus://browser/start" }),
                    )?);
                }
                "navigate" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    let url = parsed.require_arg(3, "url")?;
                    print_json(&call_bridge(
                        "browser-navigate",
                        json!({ "panelId": id, "url": url }),
                    )?);
                }
                "snapshot" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        "browser-snapshot",
                        json!({
                            "panelId": id,
                            "maxText": parsed.int_flag("max-text")?,
                            "maxElements": parsed.int_flag("max-elements")?
                        }),
                    )?);
                }
                "eval" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    let expr = parsed.text_arg(3, "expression")?;
                    print_json(&call_bridge(
                        "browser-evaluate",
                        json!({ "panelId": id, "expression": expr }),
                    )?);
                }
                "url" | "title" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        &format!("browser-get-{}", sub),
                        json!({ "panelId": id }),
                    )?);
                }
                "reload" | "back" | "forward" | "screenshot" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        &format!("browser-{}", sub),
                        json!({ "panelId": id }),
                    )?);
                }
                "console" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        "browser-get-console",
                        json!({ "panelId": id, "limit": parsed.int_flag("limit")? }),
                    )?);
                }
                "network" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        "browser-network",
                        json!({
                            "panelId": id,
                            "limit": parsed.int_flag("limit")?,
                            "filter": parsed.flag("filter"),
                            "failed": parsed.has_flag("failed"),
                            "clear": parsed.has_flag("clear")
                        }),
                    )?);
                }
                _ => return Err(format!("Unknown browser command: {}", sub)),
            }
        }
        "mission" => {
            let sub = parsed.positionals.get(1).map(String::as_str).unwrap_or("");
            match sub {
                "list" => print_json(&call_bridge(
                    "mission-list",
                    json!({ "status": parsed.flag("status") }),
                )?),
                "get" => {
                    let id = parsed.require_arg(2, "missionId")?;
                    print_json(&call_bridge("mission-get", json!({ "missionId": id }))?);
                }
                "active" => print_json(&call_bridge("mission-get-active", json!({}))?),
                "set-active" => {
                    let id = parsed.require_arg(2, "missionId")?;
                    print_json(&call_bridge(
                        "mission-set-active",
                        json!({ "missionId": if id == "none" { Value::Null } else { Value::String(id) } }),
                    )?);
                }
                "create" => {
                    let title = parsed
                        .flag("title")
                        .ok_or_else(|| "--title is required".to_string())?;
                    let objective = parsed
                        .flag("objective")
                        .ok_or_else(|| "--objective is required".to_string())?;
                    print_json(&call_bridge(
                        "mission-create",
                        json!({
                            "input": {
                                "title": title,
                                "objective": objective,
                                "acceptanceCriteria": parsed.flag_list("criteria"),
                                "priority": parsed.flag("priority").unwrap_or("normal")
                            }
                        }),
                    )?);
                }
                "transition" => {
                    let id = parsed.require_arg(2, "missionId")?;
                    let status = parsed.require_arg(3, "status")?;
                    let rev = parsed
                        .int_flag("rev")?
                        .ok_or_else(|| "--rev is required".to_string())?;
                    print_json(&call_bridge(
                        "mission-transition",
                        json!({
                            "missionId": id,
                            "status": status,
                            "expectedRevision": rev
                        }),
                    )?);
                }
                "task-create" => {
                    let id = parsed.require_arg(2, "missionId")?;
                    let rev = parsed
                        .int_flag("rev")?
                        .ok_or_else(|| "--rev is required".to_string())?;
                    print_json(&call_bridge(
                        "mission-task-create",
                        json!({
                            "missionId": id,
                            "expectedRevision": rev,
                            "input": {
                                "title": parsed.flag("title"),
                                "instructions": parsed.flag("instructions"),
                                "assignedNodeId": parsed.flag("assign"),
                                "dependsOn": parsed.flag_list("depends")
                            }
                        }),
                    )?);
                }
                "task-update" => {
                    let id = parsed.require_arg(2, "missionId")?;
                    let tid = parsed.require_arg(3, "taskId")?;
                    let rev = parsed
                        .int_flag("rev")?
                        .ok_or_else(|| "--rev is required".to_string())?;
                    print_json(&call_bridge(
                        "mission-task-update",
                        json!({
                            "missionId": id,
                            "taskId": tid,
                            "expectedRevision": rev,
                            "patch": {
                                "title": parsed.flag("title"),
                                "instructions": parsed.flag("instructions"),
                                "status": parsed.flag("status"),
                                "evidence": if parsed.flags.contains_key("evidence") { Some(parsed.flag_list("evidence")) } else { None },
                                "assignedNodeId": parsed.flag("assign")
                            }
                        }),
                    )?);
                }
                "report" => {
                    let id = parsed.require_arg(2, "missionId")?;
                    let rev = parsed
                        .int_flag("rev")?
                        .ok_or_else(|| "--rev is required".to_string())?;
                    let summary = if parsed.has_flag("stdin") {
                        parsed.text_arg(3, "summary")?
                    } else {
                        parsed
                            .flag("summary")
                            .ok_or_else(|| "--summary is required".to_string())?
                            .to_string()
                    };
                    print_json(&call_bridge(
                        "mission-submit-report",
                        json!({
                            "missionId": id,
                            "expectedRevision": rev,
                            "input": {
                                "summary": summary,
                                "outcome": parsed.flag("outcome").unwrap_or("completed"),
                                "evidence": parsed.flag_list("evidence")
                            }
                        }),
                    )?);
                }
                _ => return Err(format!("Unknown mission command: {}", sub)),
            }
        }
        "android" => {
            let sub = parsed.positionals.get(1).map(String::as_str).unwrap_or("");
            match sub {
                "devices" => print_json(&call_bridge("android-devices", json!({}))?),
                "open" => {
                    let serial = parsed.require_arg(2, "serial")?;
                    print_json(&call_bridge(
                        "android-open",
                        json!({ "serial": serial, "name": parsed.flag("name") }),
                    )?);
                }
                "info" | "app" | "screenshot" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        &format!("android-{}", sub),
                        json!({ "panelId": id }),
                    )?);
                }
                "ui" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    print_json(&call_bridge(
                        "android-ui",
                        json!({ "panelId": id, "limit": parsed.int_flag("limit")? }),
                    )?);
                }
                "shell" => {
                    let id = parsed.require_arg(2, "panelId")?;
                    let command = parsed.text_arg(3, "command")?;
                    let res = call_bridge(
                        "android-shell",
                        json!({ "panelId": id, "command": command }),
                    )?;
                    if parsed.has_flag("json") {
                        print_json(&res);
                    } else {
                        println!(
                            "{}",
                            res.get("output").and_then(|v| v.as_str()).unwrap_or("")
                        );
                    }
                }
                _ => return Err(format!("Unknown android command: {}", sub)),
            }
        }
        "memory" => {
            let sub = parsed.positionals.get(1).map(String::as_str).unwrap_or("");
            match sub {
                "list" => print_json(&call_bridge(
                    "memory-list",
                    json!({
                        "type": parsed.flag("type"),
                        "tag": parsed.flag("tag")
                    }),
                )?),
                "search" => {
                    let query = if parsed.positionals.len() > 2 {
                        parsed.positionals[2..].join(" ")
                    } else {
                        String::new()
                    };
                    print_json(&call_bridge(
                        "memory-search",
                        json!({
                            "query": query,
                            "type": parsed.flag("type"),
                            "tag": parsed.flag("tag"),
                            "limit": parsed.int_flag("limit")?.unwrap_or(8)
                        }),
                    )?);
                }
                "read" => {
                    let slug = parsed.require_arg(2, "slug")?;
                    let res = call_bridge("memory-read", json!({ "slug": slug }))?;
                    if parsed.has_flag("raw") {
                        println!(
                            "{}",
                            res.get("content").and_then(|v| v.as_str()).unwrap_or("")
                        );
                    } else {
                        print_json(&res);
                    }
                }
                "write" => {
                    let slug = parsed.require_arg(2, "slug")?;
                    let content = parsed.text_arg(3, "content")?;
                    let tags = parsed
                        .flag_list("tags")
                        .into_iter()
                        .chain(parsed.flag_list("tag"))
                        .collect::<Vec<_>>();
                    let links = parsed
                        .flag_list("links")
                        .into_iter()
                        .chain(parsed.flag_list("link"))
                        .collect::<Vec<_>>();
                    print_json(&call_bridge(
                        "memory-write",
                        json!({
                            "slug": slug,
                            "title": parsed.flag("title"),
                            "type": parsed.flag("type"),
                            "tags": if tags.is_empty() { Value::Null } else { json!(tags) },
                            "links": if links.is_empty() { Value::Null } else { json!(links) },
                            "content": content
                        }),
                    )?);
                }
                "append" => {
                    let slug = parsed.require_arg(2, "slug")?;
                    let content = parsed.text_arg(3, "content")?;
                    print_json(&call_bridge(
                        "memory-append",
                        json!({
                            "slug": slug,
                            "content": content
                        }),
                    )?);
                }
                "link" => {
                    let from = parsed.require_arg(2, "fromSlug")?;
                    let to = parsed
                        .flag("to")
                        .map(ToString::to_string)
                        .or_else(|| parsed.positionals.get(3).cloned())
                        .ok_or_else(|| "Missing --to <toSlug>".to_string())?;
                    print_json(&call_bridge(
                        "memory-link",
                        json!({ "from": from, "to": to }),
                    )?);
                }
                "delete" => {
                    let slug = parsed.require_arg(2, "slug")?;
                    print_json(&call_bridge("memory-delete", json!({ "slug": slug }))?);
                }
                "graph" => print_json(&call_bridge("memory-graph", json!({}))?),
                "handoff" => {
                    let summary = if parsed.has_flag("stdin") {
                        parsed.text_arg(2, "summary")?
                    } else {
                        parsed
                            .flag("summary")
                            .map(ToString::to_string)
                            .or_else(|| {
                                if parsed.positionals.len() > 2 {
                                    Some(parsed.positionals[2..].join(" "))
                                } else {
                                    None
                                }
                            })
                            .ok_or_else(|| "Missing --summary <text> (or pass --stdin)".to_string())?
                    };
                    let files = parsed.flag_list("files");
                    let links = parsed.flag_list("links");
                    print_json(&call_bridge(
                        "memory-handoff",
                        json!({
                            "summary": summary,
                            "nextSteps": parsed.flag("next"),
                            "files": files,
                            "links": links
                        }),
                    )?);
                }
                _ => return Err(format!("Unknown memory command: {}", sub)),
            }
        }
        _ => return Err(format!("Unknown command: {}", cmd)),
    }

    Ok(())
}
