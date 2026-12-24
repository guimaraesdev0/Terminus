const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { getChannel } = require('./release-settings.cjs');

const root = path.join(__dirname, '..');
const channel = process.env.TERMINUS_RELEASE_CHANNEL || 'stable';
const identity = getChannel(channel);
const version = process.env.VERSION || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const platform = String(process.env.TERMINUS_BUNDLE_PLATFORM || process.platform).toLowerCase();
const arch = String(process.env.TERMINUS_BUNDLE_ARCH || (process.arch === 'arm64' ? 'arm64' : 'x64')).toLowerCase();
const target = process.env.TERMINUS_BUNDLE_TARGET || '';

function bundleRoot() {
  const candidates = [
    target ? path.join(root, 'src-tauri', 'target', target, 'release', 'bundle') : null,
    path.join(root, 'src-tauri', 'target', 'release', 'bundle')
  ].filter(Boolean);
  const found = candidates.find((dir) => fs.existsSync(dir));
  if (!found) throw new Error(`Tauri bundle directory not found. Looked in: ${candidates.join(', ')}`);
  return found;
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function firstMatch(files, predicate) {
  const match = files.find(predicate);
  if (!match) throw new Error(`No Tauri artifact matched for ${platform}/${arch}. Found: ${files.map((file) => path.basename(file)).join(', ') || '(none)'}`);
  return match;
}

function copyAs(source, destName, outDir) {
  const dest = path.join(outDir, destName);
  fs.copyFileSync(source, dest);
  console.log(`Collected ${path.basename(source)} -> ${destName}`);
  return dest;
}

function zipAppBundle(appDir, dest) {
  if (process.platform === 'darwin') {
    execFileSync('ditto', ['-c', '-k', '--keepParent', appDir, dest], { stdio: 'inherit' });
    return;
  }
  throw new Error('macOS .app zipping requires ditto on Darwin.');
}

const files = walk(bundleRoot());
const outDir = path.join(root, 'release', version);
fs.mkdirSync(outDir, { recursive: true });
const prefix = identity.artifactPrefix;

if (platform === 'win' || platform === 'windows' || platform === 'win32') {
  const setup = firstMatch(files, (file) => file.toLowerCase().endsWith('.exe') && /setup/i.test(path.basename(file)));
  copyAs(setup, `${prefix}-Windows-${version}-Setup.exe`, outDir);
} else if (platform === 'mac' || platform === 'macos' || platform === 'darwin') {
  const dmg = firstMatch(files, (file) => file.toLowerCase().endsWith('.dmg'));
  copyAs(dmg, `${prefix}-Mac-${version}-${arch}.dmg`, outDir);
  const macosDir = path.join(bundleRoot(), 'macos');
  const appBundle = fs.existsSync(macosDir)
    ? fs.readdirSync(macosDir).map((name) => path.join(macosDir, name)).find((entry) => entry.endsWith('.app'))
    : null;
  if (!appBundle) throw new Error('macOS .app bundle not found.');
  const zipPath = path.join(outDir, `${prefix}-Mac-${version}-${arch}.zip`);
  zipAppBundle(appBundle, zipPath);
  console.log(`Collected ${path.basename(appBundle)} -> ${path.basename(zipPath)}`);
} else if (platform === 'linux') {
  const appImage = firstMatch(files, (file) => file.toLowerCase().endsWith('.appimage'));
  copyAs(appImage, `${prefix}-Linux-${version}-x64.AppImage`, outDir);
} else {
  throw new Error(`Unsupported bundle platform: ${platform}`);
}
