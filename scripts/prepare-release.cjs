const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const { getChannel } = require('./release-settings.cjs');

function normalizeIcon(buffer, size = 512) {
  const source = PNG.sync.read(buffer);
  const output = new PNG({ width: size, height: size });
  output.data.fill(0);
  const scale = size / Math.max(source.width, source.height);
  const width = Math.round(source.width * scale);
  const height = Math.round(source.height * scale);
  const offsetX = Math.floor((size - width) / 2);
  const offsetY = Math.floor((size - height) / 2);
  // Center and resample proportionally; retain transparency and all artwork.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(source.width - 1, (x + .5) / scale - .5));
      const sy = Math.max(0, Math.min(source.height - 1, (y + .5) / scale - .5));
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, source.width - 1), y1 = Math.min(y0 + 1, source.height - 1);
      const dx = sx - x0, dy = sy - y0;
      const pixels = [[x0, y0, (1 - dx) * (1 - dy)], [x1, y0, dx * (1 - dy)], [x0, y1, (1 - dx) * dy], [x1, y1, dx * dy]];
      const target = ((y + offsetY) * size + x + offsetX) * 4;
      let alpha = 0;
      const color = [0, 0, 0];
      for (const [px, py, weight] of pixels) {
        const index = (py * source.width + px) * 4;
        const contribution = source.data[index + 3] / 255 * weight;
        alpha += contribution;
        for (let channel = 0; channel < 3; channel++) color[channel] += source.data[index + channel] * contribution;
      }
      for (let channel = 0; channel < 3; channel++) output.data[target + channel] = alpha ? Math.round(color[channel] / alpha) : 0;
      output.data[target + 3] = Math.round(alpha * 255);
    }
  }
  return PNG.sync.write(output);
}

function prepareRelease(channel) {
  const identity = getChannel(channel);
  const root = path.join(__dirname, '..');
  const target = path.join(root, 'build', 'channel-icons', `${identity.channel}.png`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, normalizeIcon(fs.readFileSync(path.join(root, 'public', identity.iconFile))));
  return target;
}
if (require.main === module) console.log(`Prepared ${prepareRelease(process.env.TERMINUS_RELEASE_CHANNEL || 'stable')}`);
module.exports = { normalizeIcon, prepareRelease };
