import zlib from 'node:zlib';
import { nativeImage, type NativeImage } from 'electron';

const ACCENT: [number, number, number] = [167, 139, 250];
const INK: [number, number, number] = [23, 23, 29];

function pngFromRgba(size: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  let offset = 0;
  for (let y = 0; y < size; y++) {
    raw[offset++] = 0;
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4;
      raw[offset++] = rgba[index];
      raw[offset++] = rgba[index + 1];
      raw[offset++] = rgba[index + 2];
      raw[offset++] = rgba[index + 3];
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])) >>> 0, 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

let crcTable: Int32Array | undefined;

function crc32(buffer: Buffer): number {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let value = n;
      for (let k = 0; k < 8; k++) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      }
      crcTable[n] = value;
    }
  }

  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ buffer[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function setPixel(rgba: Uint8Array, size: number, x: number, y: number, color: [number, number, number], alpha: number): void {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const index = (y * size + x) * 4;
  rgba[index] = color[0];
  rgba[index + 1] = color[1];
  rgba[index + 2] = color[2];
  rgba[index + 3] = alpha;
}

function drawLine(
  rgba: Uint8Array,
  size: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: [number, number, number],
  thickness: number
): void {
  const deltaX = x1 - x0;
  const deltaY = y1 - y0;
  const steps = Math.max(Math.abs(deltaX), Math.abs(deltaY), 1);
  for (let step = 0; step <= steps; step++) {
    const t = step / steps;
    const cx = Math.round(x0 + deltaX * t);
    const cy = Math.round(y0 + deltaY * t);
    for (let ty = -thickness; ty <= thickness; ty++) {
      for (let tx = -thickness; tx <= thickness; tx++) {
        setPixel(rgba, size, cx + tx, cy + ty, color, 255);
      }
    }
  }
}

export function createTerminusTrayIcon(size = 32): NativeImage {
  const rgba = new Uint8Array(size * size * 4);
  const inset = Math.max(2, Math.round(size * 0.16));
  const radius = Math.max(2, Math.round(size * 0.24));
  const x0 = inset;
  const x1 = size - inset - 1;
  const y0 = inset;
  const y1 = size - inset - 1;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = Math.min(Math.max(x, x0), x1);
      const py = Math.min(Math.max(y, y0), y1);
      const dx = x - px;
      const dy = y - py;
      if (dx * dx + dy * dy <= radius * radius) {
        const index = (y * size + x) * 4;
        rgba[index] = ACCENT[0];
        rgba[index + 1] = ACCENT[1];
        rgba[index + 2] = ACCENT[2];
        rgba[index + 3] = 255;
      }
    }
  }

  const s = (value: number): number => value / 100 * size;
  drawLine(rgba, size, s(30), s(38), s(50), s(50), INK, Math.max(1, Math.round(size / 32)));
  drawLine(rgba, size, s(50), s(50), s(30), s(62), INK, Math.max(1, Math.round(size / 32)));
  drawLine(rgba, size, s(44), s(70), s(72), s(70), INK, Math.max(1, Math.round(size / 32)));

  return nativeImage.createFromBuffer(pngFromRgba(size, rgba));
}
