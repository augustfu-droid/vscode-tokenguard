'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const MEDIA_DIR = path.resolve(__dirname, '..', 'media');

function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = buildCrcTable();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(tag, data) {
  const tagBuf = Buffer.from(tag, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([tagBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, tagBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pointInShield(nx, ny) {
  if (ny < 0.16 || ny > 0.86) return false;
  if (ny <= 0.50) {
    return Math.abs(nx - 0.5) <= 0.28;
  }
  const t = (ny - 0.50) / 0.36;
  const halfWidth = 0.28 * (1 - t * 0.92);
  return Math.abs(nx - 0.5) <= halfWidth;
}

function renderIconPng(size = 128) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;
  const half = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.max(Math.abs(x + 0.5 - half) - (half - radius), 0);
      const dy = Math.max(Math.abs(y + 0.5 - half) - (half - radius), 0);
      const dist = Math.hypot(dx, dy);
      const alpha = dist <= radius
        ? 255
        : (dist < radius + 1 ? Math.round((1 - (dist - radius)) * 255) : 0);

      const t = (x + y) / Math.max(1, (size - 1) * 2);
      let r = Math.round(11 + 12 * t);
      let g = Math.round(18 + 26 * t);
      let b = Math.round(34 + 28 * t);

      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      if (pointInShield(nx, ny)) {
        r = Math.round(56 + (34 - 56) * t);
        g = Math.round(189 + (197 - 189) * t);
        b = Math.round(248 + (94 - 248) * t);

        const inner = Math.abs(nx - 0.5) <= 0.19 && ny >= 0.25 && ny <= 0.72 && (ny <= 0.50 || Math.abs(nx - 0.5) <= 0.19 * (1 - ((ny - 0.5) / 0.26) * 0.92));
        if (inner) {
          r = 11;
          g = 15;
          b = 23;
          const inTopBar = ny >= 0.33 && ny <= 0.40 && Math.abs(nx - 0.5) <= 0.13;
          const inStem = ny >= 0.33 && ny <= 0.62 && Math.abs(nx - 0.5) <= 0.042;
          if (inTopBar || inStem) {
            r = 240;
            g = 249;
            b = 255;
          }
        }
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = alpha;
    }
  }

  return encodePng(size, size, rgba);
}

function main() {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const pngPath = path.join(MEDIA_DIR, 'icon.png');
  fs.writeFileSync(pngPath, renderIconPng(128));
  const svgPath = path.join(MEDIA_DIR, 'icon.svg');
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">',
    '  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#22c55e"/></linearGradient></defs>',
    '  <rect width="128" height="128" rx="28" fill="#0b0f17"/>',
    '  <path d="M28 22h72v42c0 24-36 46-36 46S28 88 28 64V22z" fill="url(#g)"/>',
    '  <path d="M39 32h50v31c0 16-25 32-25 32S39 79 39 63V32z" fill="#0b0f17"/>',
    '  <path d="M47 42h34v9H69v29H59V51H47z" fill="#f0f9ff"/>',
    '</svg>',
    '',
  ].join('\n');
  fs.writeFileSync(svgPath, svg, 'utf8');
  console.log(`Generated ${pngPath} and ${svgPath}`);
}

if (require.main === module) {
  main();
}

module.exports = { renderIconPng };
