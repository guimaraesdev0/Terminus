import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

// Thin adb wrapper used by Android canvas nodes and the `terminus android` CLI.
// Every device command is pinned to one serial with `adb -s <serial>`.

export interface AndroidDevice {
  serial: string;
  state: string;
  model: string | null;
  product: string | null;
  device: string | null;
  transportId: string | null;
}

export interface AndroidUiNode {
  index: number;
  text: string;
  description: string;
  resourceId: string;
  className: string;
  package: string;
  clickable: boolean;
  enabled: boolean;
  focused: boolean;
  checked: boolean | null;
  scrollable: boolean;
  password: boolean;
  bounds: { left: number; top: number; right: number; bottom: number };
  center: { x: number; y: number };
}

export class AndroidError extends Error {}

let cachedAdbPath: string | null = null;

export function resolveAdbPath(): string {
  if (cachedAdbPath) return cachedAdbPath;
  const executable = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const sdkRoots = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk') : null,
    process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Android', 'sdk') : path.join(os.homedir(), 'Android', 'Sdk')
  ].filter((root): root is string => Boolean(root));

  const extraDirs = process.platform === 'win32'
    ? []
    : ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin')];

  const candidates = [
    ...sdkRoots.map((root) => path.join(root, 'platform-tools', executable)),
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, executable)),
    ...extraDirs.map((dir) => path.join(dir, executable))
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new AndroidError('adb was not found. Install Android SDK platform-tools or set ANDROID_HOME.');
  }
  cachedAdbPath = found;
  return found;
}

function adb(args: string[], options: { timeoutMs?: number; binary: true }): Promise<Buffer>;
function adb(args: string[], options?: { timeoutMs?: number; binary?: false }): Promise<string>;
function adb(args: string[], options: { timeoutMs?: number; binary?: boolean } = {}): Promise<string | Buffer> {
  const adbPath = resolveAdbPath();
  return new Promise((resolve, reject) => {
    execFile(adbPath, args, {
      encoding: options.binary ? 'buffer' : 'utf8',
      timeout: options.timeoutMs ?? 20000,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || '').trim() || error.message;
        reject(new AndroidError(`adb ${args.filter((arg) => arg !== '-s').slice(0, 4).join(' ')} failed: ${detail}`));
        return;
      }
      resolve(stdout as string | Buffer);
    });
  });
}

const device = (serial: string, args: string[]) => ['-s', serial, ...args];

export async function listDevices(): Promise<AndroidDevice[]> {
  const output = await adb(['devices', '-l']);
  return output
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [serial, state, ...rest] = line.split(/\s+/);
      const props = Object.fromEntries(rest
        .map((part) => part.split(':'))
        .filter((pair) => pair.length === 2));
      return {
        serial,
        state,
        model: props.model ? props.model.replace(/_/g, ' ') : null,
        product: props.product ?? null,
        device: props.device ?? null,
        transportId: props.transport_id ?? null
      };
    });
}

export async function assertDeviceOnline(serial: string): Promise<void> {
  const devices = await listDevices();
  const match = devices.find((item) => item.serial === serial);
  if (!match) throw new AndroidError(`Android device not connected: ${serial}`);
  if (match.state !== 'device') throw new AndroidError(`Android device ${serial} is ${match.state}.`);
}

export const shell = (serial: string, command: string, timeoutMs = 30000) =>
  adb(device(serial, ['shell', command]), { timeoutMs });

// Emulator console commands (geo, sms, power, ...); only emulators accept them.
export const emulatorCommand = (serial: string, args: string[]) =>
  adb(device(serial, ['emu', ...args]), { timeoutMs: 10000 });

export async function screencap(serial: string): Promise<Buffer> {
  const png = await adb(device(serial, ['exec-out', 'screencap', '-p']), { binary: true, timeoutMs: 15000 });
  if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) {
    throw new AndroidError('Device returned an invalid screenshot.');
  }
  return png;
}

export function pngSize(png: Buffer): { width: number; height: number } {
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

const toInt = (value: number) => String(Math.round(value));

export const tap = (serial: string, x: number, y: number) =>
  shell(serial, `input tap ${toInt(x)} ${toInt(y)}`);

export const swipe = (serial: string, x1: number, y1: number, x2: number, y2: number, durationMs = 300) =>
  shell(serial, `input swipe ${toInt(x1)} ${toInt(y1)} ${toInt(x2)} ${toInt(y2)} ${toInt(durationMs)}`);

export const longPress = (serial: string, x: number, y: number, durationMs = 800) =>
  swipe(serial, x, y, x, y, durationMs);

// `input text` takes one shell word: spaces become %s and shell metacharacters
// are escaped. It only supports ASCII, and silently drops the whole text when
// it contains a double quote, so both are rejected up front.
export async function typeText(serial: string, text: string): Promise<void> {
  if (/[^\x20-\x7e\n]/.test(text)) {
    throw new AndroidError('adb input text only supports ASCII characters.');
  }
  if (text.includes('"')) {
    throw new AndroidError('adb input text cannot type double quotes (").');
  }
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index]) {
      const escaped = lines[index]
        .replace(/([\\'"`$&|;<>()*~?!#[\]{}])/g, '\\$1')
        .replace(/ /g, '%s');
      await shell(serial, `input text ${escaped}`);
    }
    if (index < lines.length - 1) await pressKey(serial, 'enter');
  }
}

const KEYCODES: Record<string, string> = {
  back: 'KEYCODE_BACK',
  home: 'KEYCODE_HOME',
  recents: 'KEYCODE_APP_SWITCH',
  enter: 'KEYCODE_ENTER',
  tab: 'KEYCODE_TAB',
  delete: 'KEYCODE_DEL',
  backspace: 'KEYCODE_DEL',
  escape: 'KEYCODE_ESCAPE',
  power: 'KEYCODE_POWER',
  menu: 'KEYCODE_MENU',
  search: 'KEYCODE_SEARCH',
  'volume-up': 'KEYCODE_VOLUME_UP',
  'volume-down': 'KEYCODE_VOLUME_DOWN',
  up: 'KEYCODE_DPAD_UP',
  down: 'KEYCODE_DPAD_DOWN',
  left: 'KEYCODE_DPAD_LEFT',
  right: 'KEYCODE_DPAD_RIGHT',
  wakeup: 'KEYCODE_WAKEUP',
  sleep: 'KEYCODE_SLEEP'
};

export const KEY_NAMES = Object.keys(KEYCODES);

export function pressKey(serial: string, key: string) {
  const normalized = key.toLowerCase();
  const code = KEYCODES[normalized] || (/^KEYCODE_[A-Z0-9_]+$/.test(key) ? key : /^\d+$/.test(key) ? key : null);
  if (!code) throw new AndroidError(`Unknown key: ${key}. Use one of ${KEY_NAMES.join(', ')} or a KEYCODE_* name.`);
  return shell(serial, `input keyevent ${code}`);
}

const decodeXml = (value: string) => value
  .replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&#10;/g, '\n')
  .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
  .replace(/&amp;/g, '&');

async function dumpUiXml(serial: string): Promise<string> {
  // Dumping to /dev/tty streams the XML without touching device storage.
  try {
    const output = await adb(device(serial, ['exec-out', 'uiautomator', 'dump', '/dev/tty']), { timeoutMs: 30000 });
    const start = output.indexOf('<?xml');
    const end = output.lastIndexOf('</hierarchy>');
    if (start >= 0 && end > start) return output.slice(start, end + '</hierarchy>'.length);
  } catch {
    // Fall back to a file dump below.
  }
  const remote = '/sdcard/terminus-ui.xml';
  await shell(serial, `uiautomator dump ${remote}`, 30000);
  const xml = await adb(device(serial, ['exec-out', 'cat', remote]), { timeoutMs: 15000 });
  if (!xml.includes('<hierarchy')) throw new AndroidError('uiautomator returned no UI hierarchy (is the screen locked?).');
  return xml;
}

// Returns the nodes an agent can act on or read: anything with text, a
// content description, a resource id, or that is clickable/scrollable.
export async function dumpUi(serial: string): Promise<AndroidUiNode[]> {
  const xml = await dumpUiXml(serial);
  const nodes: AndroidUiNode[] = [];
  const nodePattern = /<node\s([^>]*?)\/?>/g;
  let match: RegExpExecArray | null;

  while ((match = nodePattern.exec(xml))) {
    const attributes: Record<string, string> = {};
    for (const attribute of match[1].matchAll(/([\w-]+)="([^"]*)"/g)) {
      attributes[attribute[1]] = decodeXml(attribute[2]);
    }
    const bounds = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(attributes.bounds || '');
    if (!bounds) continue;
    const [left, top, right, bottom] = bounds.slice(1).map(Number);
    if (right <= left || bottom <= top) continue;

    const text = attributes.text || '';
    const description = attributes['content-desc'] || '';
    const resourceId = attributes['resource-id'] || '';
    const clickable = attributes.clickable === 'true' || attributes['long-clickable'] === 'true';
    const scrollable = attributes.scrollable === 'true';
    if (!text && !description && !resourceId && !clickable && !scrollable) continue;

    nodes.push({
      index: nodes.length,
      text,
      description,
      resourceId,
      className: attributes.class || '',
      package: attributes.package || '',
      clickable,
      enabled: attributes.enabled !== 'false',
      focused: attributes.focused === 'true',
      checked: attributes.checkable === 'true' ? attributes.checked === 'true' : null,
      scrollable,
      password: attributes.password === 'true',
      bounds: { left, top, right, bottom },
      center: { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }
    });
  }

  return nodes;
}

export function findUiNode(
  nodes: AndroidUiNode[],
  target: { index?: number; text?: string; resourceId?: string }
): AndroidUiNode {
  if (typeof target.index === 'number') {
    const node = nodes[target.index];
    if (!node) throw new AndroidError(`No UI element at index ${target.index} (run terminus android ui again).`);
    return node;
  }
  if (target.resourceId) {
    const wanted = target.resourceId;
    const node = nodes.find((item) => item.resourceId === wanted || item.resourceId.endsWith(`:id/${wanted}`));
    if (!node) throw new AndroidError(`No UI element with resource id ${wanted}.`);
    return node;
  }
  if (target.text) {
    const wanted = target.text.toLowerCase();
    const exact = nodes.find((item) => item.text.toLowerCase() === wanted || item.description.toLowerCase() === wanted);
    const partial = exact || nodes.find((item) => (
      item.text.toLowerCase().includes(wanted) || item.description.toLowerCase().includes(wanted)
    ));
    if (!partial) throw new AndroidError(`No UI element with text "${target.text}".`);
    return partial;
  }
  throw new AndroidError('Pass coordinates, an index, --text or --id.');
}

export async function currentApp(serial: string): Promise<{ package: string | null; activity: string | null }> {
  const output = await shell(serial, 'dumpsys activity activities');
  const line = output.split(/\r?\n/).find((item) => /mResumedActivity|topResumedActivity|ResumedActivity:/.test(item)) || '';
  const component = /\s([\w.]+)\/([\w.$]+)/.exec(line);
  if (!component) return { package: null, activity: null };
  const activity = component[2].startsWith('.') ? component[1] + component[2] : component[2];
  return { package: component[1], activity };
}

export async function listPackages(serial: string, includeSystem = false): Promise<string[]> {
  const output = await shell(serial, `pm list packages${includeSystem ? '' : ' -3'}`);
  return output.split(/\r?\n/)
    .map((line) => line.trim().replace(/^package:/, ''))
    .filter(Boolean)
    .sort();
}

const assertPackageName = (packageName: string) => {
  if (!/^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/.test(packageName)) throw new AndroidError(`Invalid package name: ${packageName}`);
};

export async function launchApp(serial: string, packageName: string) {
  assertPackageName(packageName);
  const output = await shell(serial, `monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`);
  if (/No activities found/i.test(output)) throw new AndroidError(`No launchable activity in ${packageName}.`);
}

export async function stopApp(serial: string, packageName: string) {
  assertPackageName(packageName);
  await shell(serial, `am force-stop ${packageName}`);
}

export async function openUrl(serial: string, url: string) {
  if (!/^[a-z][\w+.-]*:\S+$/i.test(url)) throw new AndroidError(`Invalid URL: ${url}`);
  await shell(serial, `am start -a android.intent.action.VIEW -d '${url.replace(/'/g, "'\\''")}'`);
}

export async function installApk(serial: string, apkPath: string) {
  if (!fs.existsSync(apkPath)) throw new AndroidError(`APK not found: ${apkPath}`);
  return adb(device(serial, ['install', '-r', apkPath]), { timeoutMs: 300000 });
}

// `-t N` keeps the last N lines before the priority filter is applied, so with
// a priority the whole buffer is filtered and the tail is cut here.
export async function logcat(serial: string, lines = 200, priority?: string) {
  const count = Math.max(1, Math.min(5000, lines));
  const args = priority
    ? ['logcat', '-d', `*:${priority.toUpperCase().slice(0, 1)}`]
    : ['logcat', '-d', '-t', String(count)];
  const output = await adb(device(serial, args), { timeoutMs: 20000 });
  return output.split(/\r?\n/).filter(Boolean).slice(-count).join('\n');
}
