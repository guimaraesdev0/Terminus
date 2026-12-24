const fs = require('node:fs');
const path = require('node:path');
const { getChannel } = require('./release-settings.cjs');

const root = path.join(__dirname, '..');
const channel = process.env.TERMINUS_RELEASE_CHANNEL || 'stable';
const identity = getChannel(channel);
const version = process.env.VERSION || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const confPath = path.join(root, 'src-tauri', 'tauri.conf.json');
const conf = JSON.parse(fs.readFileSync(confPath, 'utf8'));

conf.productName = identity.productName;
conf.version = version;
conf.identifier = identity.appId;
conf.bundle = conf.bundle || {};
conf.bundle.active = true;

fs.writeFileSync(confPath, `${JSON.stringify(conf, null, 2)}\n`);
console.log(`Prepared Tauri ${identity.productName} ${version} (${identity.appId})`);
