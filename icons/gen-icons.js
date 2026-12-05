// gen-icons.js — 生成 K 线风格 PWA 图标（仅 Node 内置模块，无第三方依赖）
// 用法: node icons/gen-icons.js  →  输出 icons/icon-192.png + icons/icon-512.png
// 设计: 深色圆角底(#0b0e11) + 三根蜡烛（红涨 #F6465D / 绿跌 #0ECB81 / 金 #F0B90B 创新高）
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---------- CRC32 ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

// ---------- 画布 ----------
function makeCanvas(size) {
  return { size, px: new Uint8Array(size * size * 4) };
}
function hex(c) {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}
function setPx(cv, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= cv.size || y >= cv.size) return;
  const i = (y * cv.size + x) * 4;
  const sa = a / 255;
  const da = cv.px[i + 3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return;
  cv.px[i] = Math.round((r * sa + cv.px[i] * da * (1 - sa)) / oa);
  cv.px[i + 1] = Math.round((g * sa + cv.px[i + 1] * da * (1 - sa)) / oa);
  cv.px[i + 2] = Math.round((b * sa + cv.px[i + 2] * da * (1 - sa)) / oa);
  cv.px[i + 3] = Math.round(oa * 255);
}
function fillRect(cv, x0, y0, x1, y1, color, alpha = 255) {
  const [r, g, b] = hex(color);
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++)
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++)
      if (x >= x0 && x < x1 && y >= y0 && y < y1) setPx(cv, x, y, r, g, b, alpha);
}
function fillRoundedRect(cv, x0, y0, x1, y1, rad, color, alpha = 255) {
  const [r, g, b] = hex(color);
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
      if (x < x0 || x >= x1 || y < y0 || y >= y1) continue;
      const cx = Math.min(Math.max(x + 0.5, x0 + rad), x1 - rad);
      const cy = Math.min(Math.max(y + 0.5, y0 + rad), y1 - rad);
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= rad * rad) setPx(cv, x, y, r, g, b, alpha);
    }
  }
}

// ---------- 图形 ----------
function candle(cv, S, cx, wickTop, wickBot, bodyTop, bodyBot, bodyW, color) {
  const wickW = 10 * S;
  fillRect(cv, cx - wickW / 2, wickTop, cx + wickW / 2, wickBot, color);
  fillRoundedRect(cv, cx - bodyW / 2, bodyTop, cx + bodyW / 2, bodyBot, 10 * S, color);
}

function draw(size) {
  const cv = makeCanvas(size);
  const S = size / 512;
  // 深色圆角底
  fillRoundedRect(cv, 0, 0, size, size, 100 * S, '#0b0e11');
  // 三根蜡烛: 红涨 -> 绿跌回调 -> 金色创新高（坐标全部按 S 缩放）
  candle(cv, S, 150 * S, 214 * S, 404 * S, 258 * S, 366 * S, 62 * S, '#F6465D');
  candle(cv, S, 266 * S, 158 * S, 372 * S, 208 * S, 326 * S, 56 * S, '#0ECB81');
  candle(cv, S, 382 * S,  96 * S, 336 * S, 138 * S, 288 * S, 66 * S, '#F0B90B');
  return cv;
}

// 2x 盒式降采样（绘制在 2 倍画布上以获得平滑边缘）
function downsample(big, factor) {
  const size = big.size / factor;
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const i = ((y * factor + dy) * big.size + (x * factor + dx)) * 4;
          const al = big.px[i + 3];
          r += big.px[i] * al; g += big.px[i + 1] * al; b += big.px[i + 2] * al;
          a += al;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round(a / (factor * factor));
    }
  }
  return { size, px: out };
}

// ---------- PNG 编码（RGBA, 8bit, filter=0, 逐行拼 scanline） ----------
function encodePNG(cv) {
  const { size, px } = cv;
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter: None
    Buffer.from(px.buffer, y * size * 4, size * 4).copy(raw, y * stride + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- main ----------
const SS = 2; // 超采样倍率
for (const size of [192, 512]) {
  const png = encodePNG(downsample(draw(size * SS), SS));
  const file = path.join(__dirname, `icon-${size}.png`);
  fs.writeFileSync(file, png);
  console.log(`${file}: ${png.length} bytes`);
}
