const fs = require('node:fs');
const { resolveRelease } = require('./release-settings.cjs');

const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
const release = resolveRelease({
  baseVersion: require('../package.json').version,
  eventName: process.env.GITHUB_EVENT_NAME,
  baseRef: process.env.GITHUB_BASE_REF,
  refName: process.env.GITHUB_REF_NAME,
  runNumber: process.env.GITHUB_RUN_NUMBER,
  runAttempt: process.env.GITHUB_RUN_ATTEMPT,
  pullRequestNumber: event.pull_request?.number
});
const output = `version=${release.version}\nchannel=${release.channel}\npublish=${release.publish}\n`;
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, output);
else process.stdout.write(output);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${release.productName} ${release.version}\n\nChannel: ${release.channel}. Publish: ${release.publish}.\n`);
