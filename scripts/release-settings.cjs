const CHANNELS = {
  stable: { channel: 'stable', productName: 'Terminus Agent', packageName: 'terminus-agent', appId: 'com.terminus.agent', executableName: 'Terminus Agent', iconFile: 'prod-icon.png', artifactPrefix: 'Terminus-Agent' },
  canary: { channel: 'canary', productName: 'Terminus Agent Canary', packageName: 'terminus-agent-canary', appId: 'com.terminus.agent.canary', executableName: 'Terminus Agent Canary', iconFile: 'canary-icon.png', artifactPrefix: 'Terminus-Agent-Canary' }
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
