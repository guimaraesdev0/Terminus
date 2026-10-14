const CHANNELS = {
  stable: { channel: 'stable', productName: 'Terminus', packageName: 'terminus', appId: 'com.terminus.app', executableName: 'Terminus', iconFile: 'prod-icon.png', artifactPrefix: 'Terminus' },
  canary: { channel: 'canary', productName: 'Terminus Canary', packageName: 'terminus-canary', appId: 'com.terminus.app.canary', executableName: 'Terminus Canary', iconFile: 'canary-icon.png', artifactPrefix: 'Terminus-Canary' }
};

function getChannel(channel = 'stable') {
  if (!Object.hasOwn(CHANNELS, channel)) throw new Error(`Unsupported release channel: ${channel}`);
  return { ...CHANNELS[channel] };
}

function resolveRelease({ baseVersion, eventName, baseRef, refName, runNumber, runAttempt, pullRequestNumber }) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(baseVersion)) throw new Error('package.json must contain a base version like 1.2.3, without a prerelease suffix.');
  const number = (value, name) => {
    if (!/^[1-9]\d*$/.test(String(value))) throw new Error(`Missing or invalid ${name}.`);
    return value;
  };
  const branch = eventName === 'pull_request' ? baseRef : refName;
  const channel = branch === 'main' ? 'stable' : 'canary';
  const publish = eventName !== 'pull_request' && ['staging', 'main'].includes(branch);
  let version = baseVersion;
  if (eventName === 'pull_request' && channel === 'canary') {
    version += `-canary.pr.${number(pullRequestNumber, 'PR number')}.${number(runAttempt, 'run attempt')}`;
  } else if (!['staging', 'main'].includes(branch)) {
    version += `-dev.${number(runNumber, 'run number')}`;
  } else if (eventName !== 'pull_request' && channel === 'canary') {
    version += `-canary.${number(runNumber, 'run number')}`;
  }
  return { branch, channel, version, publish, ...getChannel(channel) };
}

module.exports = { getChannel, resolveRelease };
