const { createReleaseConfig } = require('./scripts/release-config.cjs');
const fs = require('node:fs');
const path = require('node:path');
const channel = process.env.TERMINUS_RELEASE_CHANNEL || 'stable';
const config = createReleaseConfig(channel);
const identityFile = path.join(__dirname, 'dist', 'release-identity.json');
if (!fs.existsSync(identityFile)) throw new Error('Build the Vite bundles before packaging (npm run build).');
const identity = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
if (identity.channel !== channel || identity.appId !== config.appId || identity.packageName !== config.extraMetadata.name) {
  throw new Error('Bundle and package channels do not match. Rebuild Vite with the same TERMINUS_RELEASE_CHANNEL before packaging.');
}
module.exports = config;
