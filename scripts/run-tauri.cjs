const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const home = os.homedir();
const extraPaths = [
  path.join(home, '.cargo', 'bin'),
  path.join(home, 'scoop', 'apps', 'mingw', 'current', 'bin'),
  path.join(home, 'scoop', 'shims')
];

const env = { ...process.env };
const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
env[pathKey] = [...extraPaths, env[pathKey] || ''].filter(Boolean).join(path.delimiter);
env.VITE_TAURI = '1';

const args = process.argv.slice(2);
const tauriBin = path.join(
  __dirname,
  '..',
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tauri.cmd' : 'tauri'
);

const child = spawn(tauriBin, args, {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32'
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
