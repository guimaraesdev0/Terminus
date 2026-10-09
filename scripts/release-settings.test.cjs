const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const { getChannel, resolveRelease } = require('./release-settings.cjs');
const { createReleaseConfig } = require('./release-config.cjs');
const { normalizeIcon } = require('./prepare-release.cjs');

const defaults = { baseVersion: '1.2.3', runNumber: '42', runAttempt: '2', pullRequestNumber: 17 };
test('PR dev -> staging validates the canary identity without publishing', () => {
  const result = resolveRelease({ ...defaults, eventName: 'pull_request', baseRef: 'staging', refName: '17/merge' });
  assert.equal(result.channel, 'canary'); assert.equal(result.version, '1.2.3-canary.pr.17.2'); assert.equal(result.publish, false);
});
test('PR staging -> main validates the exact stable version and identity', () => {
  const result = resolveRelease({ ...defaults, eventName: 'pull_request', baseRef: 'main', refName: '17/merge' });
  const push = resolveRelease({ ...defaults, eventName: 'push', refName: 'main' });
  assert.equal(result.channel, 'stable'); assert.equal(result.version, push.version); assert.equal(result.packageName, push.packageName); assert.equal(result.appId, push.appId); assert.equal(result.publish, false); assert.equal(push.publish, true);
});
test('pushes to staging publish canary; pushes to main publish stable', () => {
  assert.equal(resolveRelease({ ...defaults, eventName: 'push', refName: 'staging' }).version, '1.2.3-canary.42');
  assert.equal(resolveRelease({ ...defaults, eventName: 'push', refName: 'staging' }).publish, true);
  assert.equal(resolveRelease({ ...defaults, eventName: 'push', refName: 'main' }).channel, 'stable');
});
test('manual runs on dev are validation only; manual release branches retain their channel', () => {
  const dev = resolveRelease({ ...defaults, eventName: 'workflow_dispatch', refName: 'dev' });
  assert.equal(dev.publish, false); assert.equal(dev.version, '1.2.3-dev.42');
  assert.equal(resolveRelease({ ...defaults, eventName: 'workflow_dispatch', refName: 'staging' }).channel, 'canary');
  assert.equal(resolveRelease({ ...defaults, eventName: 'workflow_dispatch', refName: 'main' }).channel, 'stable');
});
test('channels cannot overwrite each other and stable identity stays compatible', () => {
  const stable = createReleaseConfig('stable'), canary = createReleaseConfig('canary');
  assert.equal(stable.appId, 'com.terminus.agent'); assert.equal(stable.productName, 'Terminus Agent'); assert.equal(stable.extraMetadata.name, 'terminus-agent');
  for (const key of ['appId', 'productName', 'executableName']) assert.notEqual(stable[key], canary[key]);
  assert.notEqual(stable.extraMetadata.name, canary.extraMetadata.name);
  for (const platform of ['win', 'mac', 'linux']) { assert.notEqual(stable[platform].artifactName, canary[platform].artifactName); assert.notEqual(stable[platform].icon, canary[platform].icon); }
  assert.equal(getChannel('canary').iconFile, 'canary-icon.png'); assert.equal(getChannel('stable').iconFile, 'prod-icon.png');
});
test('unknown channels and malformed version/run inputs fail rather than publish a wrong identity', () => {
  assert.throws(() => getChannel('staging')); assert.throws(() => resolveRelease({ ...defaults, baseVersion: '1.2.3-canary.1', eventName: 'push', refName: 'main' }));
  assert.throws(() => resolveRelease({ ...defaults, runNumber: 'oops', eventName: 'push', refName: 'staging' }));
});
test('update feeds stay isolated and use the existing public URL', () => {
  assert.equal(createReleaseConfig('stable', 'https://updates.example.test/releases/').publish.url, 'https://updates.example.test/releases/stable');
  assert.equal(createReleaseConfig('canary', 'https://updates.example.test/releases/').publish.url, 'https://updates.example.test/releases/canary');
  assert.throws(() => createReleaseConfig('stable', 'file:///tmp/releases'));
});
test('both user icons normalize to square, transparent macOS-compatible PNGs without rewriting originals', () => {
  for (const channel of ['stable', 'canary']) {
    const file = path.join(__dirname, '..', 'public', getChannel(channel).iconFile);
    const original = fs.readFileSync(file);
    const icon = PNG.sync.read(normalizeIcon(original));
    assert.equal(icon.width, 512); assert.equal(icon.height, 512); assert.equal(icon.data[3], 0);
    assert(icon.data.some((value, index) => index % 4 === 3 && value > 0));
    assert.deepEqual(fs.readFileSync(file), original);
  }
});
