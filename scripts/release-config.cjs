const fs = require('node:fs');
const path = require('node:path');
const JSON5 = require('json5');
const { getChannel } = require('./release-settings.cjs');

function createReleaseConfig(channel, updateUrl = process.env.TERMINUS_UPDATE_URL || 'https://updates.terminus.invalid') {
  const identity = getChannel(channel);
  const base = JSON5.parse(fs.readFileSync(path.join(__dirname, '..', 'electron-builder.json5'), 'utf8'));
  const icon = `build/channel-icons/${identity.channel}.png`;
  const feed = new URL(updateUrl.trim());
  if (!['https:', 'http:'].includes(feed.protocol)) throw new Error('TERMINUS_UPDATE_URL must be an HTTP(S) public URL.');
  return {
    ...base,
    appId: identity.appId,
    productName: identity.productName,
    executableName: identity.executableName,
    extraMetadata: { name: identity.packageName, terminusReleaseChannel: identity.channel },
    publish: { ...base.publish, provider: 'generic', url: `${feed.href.replace(/\/+$/, '')}/${identity.channel}` },
    mac: { ...base.mac, icon, artifactName: `${identity.artifactPrefix}-Mac-\${version}-\${arch}.\${ext}` },
    win: { ...base.win, icon, artifactName: `${identity.artifactPrefix}-Windows-\${version}-Setup.\${ext}` },
    nsis: { ...base.nsis, shortcutName: identity.productName },
    linux: { ...base.linux, icon, executableName: identity.packageName, desktop: { StartupWMClass: identity.packageName }, artifactName: `${identity.artifactPrefix}-Linux-\${version}-\${arch}.\${ext}` }
  };
}
module.exports = { createReleaseConfig };
