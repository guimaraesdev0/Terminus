const fs = require('node:fs');
const path = require('node:path');

const version = String(process.argv[2] || process.env.VERSION || '').trim();
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error(`Invalid release version: ${version || '(empty)'}`);
}

const root = path.join(__dirname, '..');

function writeJsonVersion(file) {
  const full = path.join(root, file);
  const json = JSON.parse(fs.readFileSync(full, 'utf8'));
  json.version = version;
  fs.writeFileSync(full, `${JSON.stringify(json, null, 2)}\n`);
}

function writeTomlVersion(file) {
  const full = path.join(root, file);
  const current = fs.readFileSync(full, 'utf8');
  if (!/^version = "/m.test(current)) {
    throw new Error(`${file} is missing a package version field.`);
  }
  fs.writeFileSync(full, current.replace(/^version = "[^"]+"/m, `version = "${version}"`));
}

writeJsonVersion('package.json');
writeJsonVersion(path.join('src-tauri', 'tauri.conf.json'));
writeTomlVersion(path.join('src-tauri', 'Cargo.toml'));
console.log(`Set release version to ${version}`);
