// Terminus CLI: controls the Terminus canvas from inside a Terminus terminal.
//
// Every terminal spawned by Terminus receives its identity through the
// environment (inherited by the agent harness and by every command it runs):
//   TERMINUS_BRIDGE_URL   local runtime bridge (http://127.0.0.1:<port>)
//   TERMINUS_SESSION      scoped credential bound to this node + project
//   TERMINUS_NODE_ID      id of the terminal node on the canvas
//   TERMINUS_PROJECT_PATH project the node belongs to
//   TERMINUS_ROLE         shell | worker | orchestrator
//
// The credential variable deliberately avoids KEY/SECRET/TOKEN in its name:
// Codex strips variables matching those words from the shell environment.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Flags = Record<string, string[]>;
type Parsed = { positionals: string[]; flags: Flags };

class UsageError extends Error {}

const BOOLEAN_FLAGS = new Set(['clear', 'no-enter', 'raw', 'json', 'stdin', 'help', 'failed', 'no-body', 'long', 'submit', 'system', 'loop', 'roads', 'default-user-agent']);

function parseArgs(argv: string[]): Parsed {
  const positionals: string[] = [];
  const flags: Flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      const name = eq >= 0 ? body.slice(0, eq) : body;
      let value: string;
      if (eq >= 0) value = body.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(name)) value = 'true';
      else {
        if (index + 1 >= argv.length) throw new UsageError(`Missing value for --${name}`);
        value = argv[++index];
      }
      (flags[name] ||= []).push(value);
      continue;
    }
    positionals.push(arg);
  }
  return { positionals, flags };
}

const flag = (flags: Flags, name: string) => flags[name]?.[flags[name].length - 1];
const flagList = (flags: Flags, name: string) => flags[name] || [];
const hasFlag = (flags: Flags, name: string) => flag(flags, name) === 'true';

function browserSettingsFlags(flags: Flags): Record<string, string | number> | undefined {
  const settings: Record<string, string | number> = {};
  for (const name of ['width', 'height']) {
    const value = intFlag(flags, name);
    if (value !== undefined) settings[name] = value;
  }
  const proxy = flag(flags, 'proxy');
  if (proxy !== undefined) {
    settings.proxyMode = proxy === 'system' || proxy === 'direct' ? proxy : 'custom';
    settings.proxyRules = settings.proxyMode === 'custom' ? proxy : '';
  }
  const bypass = flag(flags, 'proxy-bypass');
  if (bypass !== undefined) settings.proxyBypassRules = bypass;
  const userAgent = flag(flags, 'user-agent');
  if (userAgent !== undefined && hasFlag(flags, 'default-user-agent')) throw new UsageError('Choose --user-agent or --default-user-agent.');
  if (userAgent !== undefined) settings.userAgent = userAgent;
  if (hasFlag(flags, 'default-user-agent')) settings.userAgent = '';
  const provider = flag(flags, 'provider');
  if (provider !== undefined && provider !== 'chromium') throw new UsageError('Supported browser provider: chromium.');
  return Object.keys(settings).length ? settings : undefined;
}

function intFlag(flags: Flags, name: string): number | undefined {
  const value = flag(flags, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new UsageError(`--${name} must be an integer`);
  return parsed;
}

function requireRevision(flags: Flags): number {
  const revision = intFlag(flags, 'rev');
  if (!revision || revision < 1) throw new UsageError('--rev <revision> is required (read it with `terminus mission get`)');
  return revision;
}

function requireArg(positionals: string[], index: number, name: string): string {
  const value = positionals[index];
  if (!value) throw new UsageError(`Missing <${name}>`);
  return value;
}

function readStdin(): string {
  return fs.readFileSync(0, 'utf-8');
}

// Text arguments can come from the remaining positionals or from stdin, which
// avoids shell-quoting problems for long or multi-line prompts.
function textArg(parsed: Parsed, from: number, name: string): string {
  if (hasFlag(parsed.flags, 'stdin')) return readStdin().replace(/\r?\n$/, '');
  const text = parsed.positionals.slice(from).join(' ');
  if (!text) throw new UsageError(`Missing <${name}> (or pass --stdin)`);
  return text;
}

// Browser targets: positional index ("3"), --index 3, or --selector "<css>".
function browserTarget(parsed: Parsed, position: number): Record<string, unknown> {
  const selector = flag(parsed.flags, 'selector');
  const index = intFlag(parsed.flags, 'index');
  const positional = parsed.positionals[position];
  if (selector) return { selector };
  if (index !== undefined) return { index };
  if (positional !== undefined && /^\d+$/.test(positional)) return { index: Number(positional) };
  if (positional) return { selector: positional };
  throw new UsageError('Missing element target: pass a snapshot index, --index <n> or --selector <css>');
}

/* eslint-disable no-control-regex -- terminal escape sequences are control characters */
function stripAnsi(text: string): string {
  return text
    // OSC sequences (window titles, hyperlinks)
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    // CSI sequences
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    // Remaining two-byte escapes
    .replace(/\u001b[@-Z\\-_]/g, '')
    .replace(/\r\n?/g, '\n');
}
/* eslint-enable no-control-regex */

const KEY_SEQUENCES: Record<string, string> = {
  enter: '\r',
  tab: '\t',
  esc: '\u001b',
  escape: '\u001b',
  backspace: '\u007f',
  up: '\u001b[A',
  down: '\u001b[B',
  right: '\u001b[C',
  left: '\u001b[D',
  'ctrl-c': '\u0003',
  'ctrl-d': '\u0004',
  'ctrl-l': '\u000c',
  'ctrl-u': '\u0015'
};

function environment() {
  const bridgeUrl = process.env.TERMINUS_BRIDGE_URL?.trim();
  const session = process.env.TERMINUS_SESSION?.trim();
  return {
    bridgeUrl,
    session,
    nodeId: process.env.TERMINUS_NODE_ID?.trim() || null,
    projectPath: process.env.TERMINUS_PROJECT_PATH?.trim() || null,
    role: process.env.TERMINUS_ROLE?.trim() || null
  };
}

async function call<T = unknown>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const env = environment();
  if (!env.bridgeUrl || !env.session) {
    throw new Error(
      'Not running inside a Terminus terminal (TERMINUS_BRIDGE_URL / TERMINUS_SESSION are not set). ' +
      'Run this command from a terminal opened on the Terminus canvas.'
    );
  }

  let response: Response;
  try {
    response = await fetch(`${env.bridgeUrl}/runtime`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-terminus-runtime-token': env.session
      },
      body: JSON.stringify({ action, payload })
    });
  } catch (error) {
    const reason = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    throw new Error(`Cannot reach the Terminus app at ${env.bridgeUrl} (${reason}). Is Terminus still running?`);
  }

  const data = await response.json().catch(() => null) as { ok?: boolean; error?: string; result?: unknown } | null;
  if (response.status === 401) {
    throw new Error('Terminus rejected this terminal session (expired or revoked). Restart the agent from the canvas.');
  }
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `Runtime bridge request failed: ${action} (HTTP ${response.status})`);
  }
  return data.result as T;
}

function print(value: unknown) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function skillPath() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.TERMINUS_SKILL_PATH,
    path.join(scriptDir, '..', 'skills', 'terminus', 'SKILL.md'),
    path.join(scriptDir, '..', 'skill', 'terminus', 'SKILL.md')
  ].filter((candidate): candidate is string => Boolean(candidate));
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

const HELP = `terminus - control the Terminus canvas from a Terminus terminal

Context
  terminus whoami                         this node, role, project and connected nodes
  terminus graph                          nodes this terminal may control (directed edges)
  terminus skill                          print the full agent guide (SKILL.md)

Terminals
  terminus terminal open [--name N] [--command CMD] [--role shell|worker|orchestrator] [--provider CLI] [--agent PROFILE_ID]
  terminus agent list|get <profileId>
  terminus terminal read <panelId> [--tail N] [--raw] [--json]
  terminus terminal write <panelId> <text...> [--no-enter] [--stdin]
  terminus terminal key <panelId> <key...>  keys: ${Object.keys(KEY_SEQUENCES).join(', ')}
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
  terminus browser home <panelId>                     local Terminus start page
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
  terminus browser request <panelId> <requestId> [--no-body]   headers, payload and response body
  terminus browser cdp <panelId> <Domain.method> [--params JSON]  raw Chrome DevTools Protocol

Android (adb devices on this machine)
  terminus android devices                list adb devices (serial, model, state)
  terminus android open <serial> [--name N]  add the device to the canvas, connected to you
  terminus android info|app <panelId>     device, screen size, foreground app/activity
  terminus android screenshot <panelId>   saves a PNG and returns its path
  terminus android ui <panelId> [--limit N]  UI elements: index, text, id, bounds, center
  terminus android tap <panelId> (<x> <y> | <index> | --text T | --id RES_ID) [--long]
  terminus android swipe <panelId> (up|down|left|right | <x1> <y1> <x2> <y2>) [--duration MS]
  terminus android type <panelId> <text...> [--into <index>|--into-text T|--into-id ID] [--clear] [--submit] [--stdin]
  terminus android key <panelId> <key...>  back, home, recents, enter, delete, tab, power, ... or KEYCODE_*
  terminus android apps <panelId> [--system]
  terminus android launch|stop <panelId> <package>
  terminus android url <panelId> <url>     open a URL / deep link
  terminus android install <panelId> <apk>
  terminus android logcat <panelId> [--lines N] [--priority E|W|I|D] [--filter TEXT]
  terminus android shell <panelId> <command...>

Android location (emulators: same as Android Studio > Extended Controls > Location)
  terminus android location <panelId>                    last fix sent and route status
  terminus android location <panelId> <lat,lng> [--alt M]  set a fixed GPS position
  terminus android route <panelId> --from LAT,LNG --to LAT,LNG [--via LAT,LNG]... [--speed KMH] [--loop]
                         [--roads [--profile driving|walking|cycling]]   follow real roads (OSRM)
  terminus android route <panelId> --file route.gpx|route.kml [--speed KMH] [--loop]
  terminus android route <panelId> status|pause|resume|stop
  terminus android route <panelId> speed <kmh>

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
                               [--title T] [--instructions I] [--depends TASK]...
  terminus mission report <missionId> --rev N --outcome completed|failed|blocked --summary S [--evidence E]...

Output is JSON unless noted. Errors go to stderr with exit code 1.`;

async function runTerminal(parsed: Parsed) {
  const [, action] = parsed.positionals;
  const { flags } = parsed;

  switch (action) {
    case 'open':
      return print(await call('create-terminal', {
        name: flag(flags, 'name'),
        initialCommand: flag(flags, 'command'),
        role: flag(flags, 'role'),
        provider: flag(flags, 'provider'),
        profileId: flag(flags, 'agent')
      }));
    case 'read': {
      const panelId = requireArg(parsed.positionals, 2, 'panelId');
      const result = await call<{ panelId: string; running: boolean; text: string }>('read-terminal', { panelId });
      let text = hasFlag(flags, 'raw') ? result.text : stripAnsi(result.text);
      const tail = intFlag(flags, 'tail');
      if (tail && tail > 0) text = text.replace(/\s+$/, '').split('\n').slice(-tail).join('\n');
      if (hasFlag(flags, 'json')) return print({ ...result, text });
      process.stdout.write(`${text}${text.endsWith('\n') ? '' : '\n'}`);
      if (!result.running) process.stderr.write(`terminus: terminal ${panelId} is not running\n`);
      return;
    }
    case 'write': {
      const panelId = requireArg(parsed.positionals, 2, 'panelId');
      const input = textArg(parsed, 3, 'text');
      return print(await call('write-terminal', { panelId, input, appendNewline: !hasFlag(flags, 'no-enter') }));
    }
    case 'key': {
      const panelId = requireArg(parsed.positionals, 2, 'panelId');
      const keys = parsed.positionals.slice(3);
      if (keys.length === 0) throw new UsageError('Missing <key>');
      const input = keys.map((key) => {
        const sequence = KEY_SEQUENCES[key.toLowerCase()];
        if (!sequence) throw new UsageError(`Unknown key: ${key}`);
        return sequence;
      }).join('');
      return print(await call('write-terminal', { panelId, input, appendNewline: false }));
    }
    default:
      throw new UsageError(`Unknown terminal command: ${action ?? '(none)'}`);
  }
}

async function runBrowser(parsed: Parsed) {
  const [, action] = parsed.positionals;
  const { flags } = parsed;
  const panelId = () => requireArg(parsed.positionals, 2, 'panelId');

  switch (action) {
    case 'open':
      return print(await call('create-browser', { target: parsed.positionals[2], name: flag(flags, 'name'), settings: browserSettingsFlags(flags) }));
    case 'list':
      return print(await call('browser-list'));
    case 'update':
      return print(await call('update-browser', { panelId: panelId(), target: flag(flags, 'url'), name: flag(flags, 'name') }));
    case 'config': {
      const settings = browserSettingsFlags(flags);
      return print(await call(settings ? 'browser-configure' : 'browser-get-config', { panelId: panelId(), settings }));
    }
    case 'home':
      return print(await call('browser-navigate', { panelId: panelId(), url: 'terminus://browser/start' }));
    case 'snapshot':
      return print(await call('browser-snapshot', {
        panelId: panelId(),
        maxText: intFlag(flags, 'max-text'),
        maxElements: intFlag(flags, 'max-elements')
      }));
    case 'element':
      return print(await call('browser-get-element', { panelId: panelId(), ...browserTarget(parsed, 3) }));
    case 'click':
    case 'hover':
    case 'focus':
      return print(await call(`browser-${action}`, { panelId: panelId(), ...browserTarget(parsed, 3) }));
    case 'type': {
      const text = hasFlag(flags, 'stdin') ? readStdin() : flag(flags, 'text');
      if (text === undefined) throw new UsageError('Missing --text <text> (or --stdin)');
      return print(await call('browser-type', { panelId: panelId(), ...browserTarget(parsed, 3), text, clear: hasFlag(flags, 'clear') }));
    }
    case 'select': {
      const value = flag(flags, 'value');
      if (value === undefined) throw new UsageError('Missing --value <value>');
      return print(await call('browser-select', { panelId: panelId(), ...browserTarget(parsed, 3), value }));
    }
    case 'eval':
      return print(await call('browser-evaluate', { panelId: panelId(), expression: textArg(parsed, 3, 'expression') }));
    case 'wait':
      return print(await call('browser-wait', {
        panelId: panelId(),
        selector: flag(flags, 'selector'),
        url: flag(flags, 'url'),
        expression: flag(flags, 'expression'),
        timeoutMs: intFlag(flags, 'timeout'),
        pollMs: intFlag(flags, 'poll')
      }));
    case 'navigate':
      return print(await call('browser-navigate', { panelId: panelId(), url: requireArg(parsed.positionals, 3, 'url') }));
    case 'url':
      return print(await call('browser-get-url', { panelId: panelId() }));
    case 'title':
      return print(await call('browser-get-title', { panelId: panelId() }));
    case 'reload':
    case 'back':
    case 'forward':
    case 'screenshot':
      return print(await call(`browser-${action}`, { panelId: panelId() }));
    case 'console':
      return print(await call('browser-get-console', { panelId: panelId(), limit: intFlag(flags, 'limit') }));
    case 'network':
      return print(await call('browser-network', {
        panelId: panelId(),
        limit: intFlag(flags, 'limit'),
        filter: flag(flags, 'filter'),
        failed: hasFlag(flags, 'failed'),
        clear: hasFlag(flags, 'clear')
      }));
    case 'request':
      return print(await call('browser-request', {
        panelId: panelId(),
        requestId: requireArg(parsed.positionals, 3, 'requestId'),
        body: !hasFlag(flags, 'no-body')
      }));
    case 'cdp': {
      const raw = flag(flags, 'params');
      let params: unknown = {};
      if (raw) {
        try {
          params = JSON.parse(raw);
        } catch {
          throw new UsageError('--params must be valid JSON');
        }
      }
      return print(await call('browser-cdp', { panelId: panelId(), method: requireArg(parsed.positionals, 3, 'method'), params }));
    }
    default:
      throw new UsageError(`Unknown browser command: ${action ?? '(none)'}`);
  }
}

// Element targets for Android: "<x> <y>", "<index>", --text, --id.
function androidTarget(parsed: Parsed, position: number): Record<string, unknown> {
  const { flags, positionals } = parsed;
  const first = positionals[position];
  const second = positionals[position + 1];
  if (flag(flags, 'text') !== undefined) return { text: flag(flags, 'text') };
  if (flag(flags, 'id') !== undefined) return { resourceId: flag(flags, 'id') };
  if (first !== undefined && second !== undefined && /^\d+$/.test(first) && /^\d+$/.test(second)) {
    return { x: Number(first), y: Number(second) };
  }
  if (first !== undefined && /^\d+$/.test(first)) return { index: Number(first) };
  if (first) return { text: first };
  throw new UsageError('Missing target: <x> <y>, <index>, --text <text> or --id <resource-id>');
}

async function runAndroid(parsed: Parsed) {
  const [, action] = parsed.positionals;
  const { flags } = parsed;
  const panelId = () => requireArg(parsed.positionals, 2, 'panelId');

  switch (action) {
    case 'devices':
      return print(await call('android-devices'));
    case 'open':
      return print(await call('android-open', { serial: requireArg(parsed.positionals, 2, 'serial'), name: flag(flags, 'name') }));
    case 'info':
    case 'app':
    case 'screenshot':
      return print(await call(`android-${action}`, { panelId: panelId() }));
    case 'ui':
      return print(await call('android-ui', { panelId: panelId(), limit: intFlag(flags, 'limit') }));
    case 'tap':
      return print(await call('android-tap', { panelId: panelId(), ...androidTarget(parsed, 3), long: hasFlag(flags, 'long') }));
    case 'swipe': {
      const id = panelId();
      const rest = parsed.positionals.slice(3);
      const durationMs = intFlag(flags, 'duration');
      if (rest.length === 1) return print(await call('android-swipe', { panelId: id, direction: rest[0], durationMs }));
      if (rest.length === 4 && rest.every((value) => /^\d+$/.test(value))) {
        const [x1, y1, x2, y2] = rest.map(Number);
        return print(await call('android-swipe', { panelId: id, x1, y1, x2, y2, durationMs }));
      }
      throw new UsageError('Usage: terminus android swipe <panelId> (up|down|left|right | x1 y1 x2 y2)');
    }
    case 'type': {
      const into = flag(flags, 'into');
      return print(await call('android-type', {
        panelId: panelId(),
        text: textArg(parsed, 3, 'text'),
        index: into !== undefined ? Number(into) : undefined,
        into: flag(flags, 'into-text'),
        resourceId: flag(flags, 'into-id'),
        clear: hasFlag(flags, 'clear'),
        submit: hasFlag(flags, 'submit')
      }));
    }
    case 'key': {
      const keys = parsed.positionals.slice(3);
      if (keys.length === 0) throw new UsageError('Missing <key>');
      return print(await call('android-key', { panelId: panelId(), keys }));
    }
    case 'apps':
      return print(await call('android-apps', { panelId: panelId(), system: hasFlag(flags, 'system') }));
    case 'launch':
    case 'stop':
      return print(await call(`android-${action}`, { panelId: panelId(), package: requireArg(parsed.positionals, 3, 'package') }));
    case 'url':
      return print(await call('android-url', { panelId: panelId(), url: requireArg(parsed.positionals, 3, 'url') }));
    case 'install':
      return print(await call('android-install', { panelId: panelId(), apk: requireArg(parsed.positionals, 3, 'apk') }));
    case 'logcat': {
      const result = await call<{ lines: string[] }>('android-logcat', {
        panelId: panelId(),
        lines: intFlag(flags, 'lines'),
        priority: flag(flags, 'priority'),
        filter: flag(flags, 'filter')
      });
      if (hasFlag(flags, 'json')) return print(result);
      process.stdout.write(`${result.lines.join('\n')}\n`);
      return;
    }
    case 'location': {
      const id = panelId();
      const rest = parsed.positionals.slice(3);
      if (rest.length === 0) return print(await call('android-location', { panelId: id }));
      const coordinates = (rest.length === 2 ? `${rest[0]},${rest[1]}` : rest[0]).split(',').map(Number);
      if (coordinates.length < 2 || coordinates.some((value) => !Number.isFinite(value))) {
        throw new UsageError('Usage: terminus android location <panelId> <lat,lng> [--alt M]');
      }
      const alt = flag(flags, 'alt');
      return print(await call('android-location', {
        panelId: id,
        lat: coordinates[0],
        lng: coordinates[1],
        ...(alt !== undefined ? { alt: Number(alt) } : {})
      }));
    }
    case 'route': {
      const id = panelId();
      const command = parsed.positionals[3];
      const speed = flag(flags, 'speed');
      if (command === 'speed') {
        return print(await call('android-route', { panelId: id, command, speedKmh: Number(requireArg(parsed.positionals, 4, 'kmh')) }));
      }
      if (command && command !== 'start') return print(await call('android-route', { panelId: id, command }));
      if (!flag(flags, 'file') && (!flag(flags, 'from') || !flag(flags, 'to'))) {
        throw new UsageError('Pass --from LAT,LNG --to LAT,LNG or --file route.gpx');
      }
      return print(await call('android-route', {
        panelId: id,
        command: 'start',
        from: flag(flags, 'from'),
        to: flag(flags, 'to'),
        via: flagList(flags, 'via'),
        file: flag(flags, 'file'),
        speedKmh: speed !== undefined ? Number(speed) : undefined,
        loop: hasFlag(flags, 'loop'),
        roads: hasFlag(flags, 'roads') ? (flag(flags, 'profile') || 'driving') : undefined
      }));
    }
    case 'shell': {
      const command = textArg(parsed, 3, 'command');
      const result = await call<{ output: string }>('android-shell', { panelId: panelId(), command });
      if (hasFlag(flags, 'json')) return print(result);
      process.stdout.write(result.output.endsWith('\n') ? result.output : `${result.output}\n`);
      return;
    }
    default:
      throw new UsageError(`Unknown android command: ${action ?? '(none)'}`);
  }
}

async function runNotepad(parsed: Parsed) {
  const [, action] = parsed.positionals;
  const { flags } = parsed;
  const notepadId = () => requireArg(parsed.positionals, 2, 'notepadId');

  switch (action) {
    case 'list':
      return print(await call('notepad-list'));
    case 'read': {
      const id = notepadId();
      const tail = intFlag(flags, 'tail');
      const result = await call<{ id: string; title: string; content: string; totalLines: number }>('notepad-read', {
        panelId: id,
        tail
      });
      if (hasFlag(flags, 'raw')) {
        process.stdout.write(result.content.endsWith('\n') ? result.content : `${result.content}\n`);
        return;
      }
      return print(result);
    }
    case 'write': {
      const id = notepadId();
      const content = hasFlag(flags, 'stdin') ? readStdin() : textArg(parsed, 3, 'text');
      return print(await call('notepad-write', { panelId: id, content }));
    }
    case 'append': {
      const id = notepadId();
      const content = hasFlag(flags, 'stdin') ? readStdin() : textArg(parsed, 3, 'text');
      return print(await call('notepad-append', { panelId: id, content }));
    }
    case 'open':
      return print(await call('notepad-create', {
        name: flag(flags, 'name'),
        content: flag(flags, 'content') || ''
      }));
    case 'update':
      return print(await call('notepad-update', {
        panelId: notepadId(),
        name: flag(flags, 'name')
      }));
    case 'connect':
      return print(await call('notepad-connect', {
        notepadId: notepadId(),
        targetNodeId: flag(flags, 'target')
      }));
    case 'disconnect':
      return print(await call('notepad-disconnect', {
        notepadId: notepadId(),
        targetNodeId: flag(flags, 'target')
      }));
    case 'close':
      return print(await call('close-panel', { panelId: notepadId() }));
    default:
      throw new UsageError(`Unknown notepad command: ${action ?? '(none)'}`);
  }
}

function missionPatch(flags: Flags) {
  const patch: Record<string, unknown> = {};
  if (flag(flags, 'title') !== undefined) patch.title = flag(flags, 'title');
  if (flag(flags, 'objective') !== undefined) patch.objective = flag(flags, 'objective');
  if (flags.criteria) patch.acceptanceCriteria = flagList(flags, 'criteria');
  if (flag(flags, 'priority') !== undefined) patch.priority = flag(flags, 'priority');
  return patch;
}

async function runMission(parsed: Parsed) {
  const [, action] = parsed.positionals;
  const { flags } = parsed;
  const missionId = () => requireArg(parsed.positionals, 2, 'missionId');

  switch (action) {
    case 'list':
      return print(await call('mission-list', { status: flag(flags, 'status') }));
    case 'get':
      return print(await call('mission-get', { missionId: missionId() }));
    case 'active':
      return print(await call('mission-get-active'));
    case 'set-active': {
      const id = missionId();
      return print(await call('mission-set-active', { missionId: id === 'none' ? null : id }));
    }
    case 'create': {
      const title = flag(flags, 'title');
      const objective = flag(flags, 'objective');
      if (!title || !objective) throw new UsageError('--title and --objective are required');
      return print(await call('mission-create', {
        input: {
          title,
          objective,
          acceptanceCriteria: flagList(flags, 'criteria'),
          priority: flag(flags, 'priority') || 'normal'
        }
      }));
    }
    case 'update':
      return print(await call('mission-update', {
        missionId: missionId(),
        expectedRevision: requireRevision(flags),
        patch: missionPatch(flags)
      }));
    case 'transition':
      return print(await call('mission-transition', {
        missionId: missionId(),
        status: requireArg(parsed.positionals, 3, 'status'),
        expectedRevision: requireRevision(flags)
      }));
    case 'task-create': {
      const title = flag(flags, 'title');
      const instructions = flag(flags, 'instructions');
      if (!title || !instructions) throw new UsageError('--title and --instructions are required');
      return print(await call('mission-task-create', {
        missionId: missionId(),
        expectedRevision: requireRevision(flags),
        input: {
          title,
          instructions,
          assignedNodeId: flag(flags, 'assign'),
          dependsOn: flagList(flags, 'depends')
        }
      }));
    }
    case 'task-update': {
      const patch: Record<string, unknown> = {};
      if (flag(flags, 'title') !== undefined) patch.title = flag(flags, 'title');
      if (flag(flags, 'instructions') !== undefined) patch.instructions = flag(flags, 'instructions');
      if (flag(flags, 'status') !== undefined) patch.status = flag(flags, 'status');
      if (flags.evidence) patch.evidence = flagList(flags, 'evidence');
      if (flags.depends) patch.dependsOn = flagList(flags, 'depends');
      const assign = flag(flags, 'assign');
      if (assign !== undefined) patch.assignedNodeId = assign === 'none' ? null : assign;
      return print(await call('mission-task-update', {
        missionId: missionId(),
        taskId: requireArg(parsed.positionals, 3, 'taskId'),
        expectedRevision: requireRevision(flags),
        patch
      }));
    }
    case 'report': {
      const outcome = flag(flags, 'outcome');
      const summary = hasFlag(flags, 'stdin') ? readStdin() : flag(flags, 'summary');
      if (!outcome || !summary) throw new UsageError('--outcome and --summary (or --stdin) are required');
      return print(await call('mission-submit-report', {
        missionId: missionId(),
        expectedRevision: requireRevision(flags),
        input: { summary, outcome, evidence: flagList(flags, 'evidence') }
      }));
    }
    default:
      throw new UsageError(`Unknown mission command: ${action ?? '(none)'}`);
  }
}

async function main(argv: string[]) {
  const parsed = parseArgs(argv);
  const [command] = parsed.positionals;

  if (!command || command === 'help' || hasFlag(parsed.flags, 'help')) {
    process.stdout.write(`${HELP}\n`);
    return;
  }

  switch (command) {
    case 'whoami':
      return print({ environment: environment(), ...(await call<Record<string, unknown>>('whoami')) });
    case 'graph':
      return print(await call('list-panels'));
    case 'agent':
      if (parsed.positionals[1] === 'list') return print(await call('agent-profile-list'));
      if (parsed.positionals[1] === 'get') return print(await call('agent-profile-get', { profileId: requireArg(parsed.positionals, 2, 'profileId') }));
      throw new UsageError('Usage: terminus agent list | terminus agent get <profileId>');
    case 'skill': {
      const file = skillPath();
      if (!file) throw new Error('SKILL.md not found next to the terminus CLI.');
      process.stdout.write(fs.readFileSync(file, 'utf-8'));
      return;
    }
    case 'terminal':
      return runTerminal(parsed);
    case 'notepad':
      return runNotepad(parsed);
    case 'panel':
      if (parsed.positionals[1] !== 'close') throw new UsageError('Usage: terminus panel close <panelId>');
      return print(await call('close-panel', { panelId: requireArg(parsed.positionals, 2, 'panelId') }));
    case 'browser':
      return runBrowser(parsed);
    case 'mission':
      return runMission(parsed);
    case 'android':
      return runAndroid(parsed);
    default:
      throw new UsageError(`Unknown command: ${command}`);
  }
}

main(process.argv.slice(2)).catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`terminus: ${message}\n`);
  if (error instanceof UsageError) process.stderr.write('Run `terminus help` for usage.\n');
  process.exit(1);
});
