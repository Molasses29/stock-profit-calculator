#!/usr/bin/env node
/*
 * 生成 PWA 图标（192 / 512，另出 512 的 maskable 版）。
 * 不依赖任何图形库：自己画像素 + 自己编码 PNG（zlib 是 Node 内置）。
 * 图案：深色圆角底 + 四根 K 线（红绿）+ 一条上扬的白色折线。
 *
 * 用法：node scripts/make-icons.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..');

/* ---------- 极简 PNG 编码 ---------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;                       // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ---------- 画布 ---------- */
function canvas(size) {
  const px = Buffer.alloc(size * size * 4);
  const blend = (x, y, r, g, b, a) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
    const i = (y * size + x) * 4;
    const sa = a, da = px[i + 3] / 255, oa = sa + da * (1 - sa);
    if (oa <= 0) return;
    px[i] = Math.round((r * sa + px[i] * da * (1 - sa)) / oa);
    px[i + 1] = Math.round((g * sa + px[i + 1] * da * (1 - sa)) / oa);
    px[i + 2] = Math.round((b * sa + px[i + 2] * da * (1 - sa)) / oa);
    px[i + 3] = Math.round(oa * 255);
  };
  return { px, size, blend };
}
function roundRect(cv, x0, y0, w, h, r, color) {
  const [R, G, B] = color;
  for (let y = Math.floor(y0); y < y0 + h; y++) {
    for (let x = Math.floor(x0); x < x0 + w; x++) {
      const dx = Math.max(x0 + r - x - 0.5, 0, x - (x0 + w - r) + 0.5);
      const dy = Math.max(y0 + r - y - 0.5, 0, y - (y0 + h - r) + 0.5);
      if (dx * dx + dy * dy <= r * r) cv.blend(x, y, R, G, B, 1);
    }
  }
}
function line(cv, x1, y1, x2, y2, w, color) {
  const [R, G, B] = color;
  const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, cx = x1 + (x2 - x1) * t, cy = y1 + (y2 - y1) * t;
    for (let oy = -w / 2; oy <= w / 2; oy += 0.5) {
      for (let ox = -w / 2; ox <= w / 2; ox += 0.5) {
        if (ox * ox + oy * oy <= (w / 2) * (w / 2)) cv.blend(cx + ox, cy + oy, R, G, B, 1);
      }
    }
  }
}

/* 与界面配色一致：红涨绿跌 */
const BG = [17, 32, 48];        // #112030 深板岩
const UP = [229, 72, 77];       // 红（涨）
const DOWN = [30, 158, 106];    // 绿（跌）
const INK = [255, 255, 255];

function drawIcon(size, opts) {
  const pad = opts.maskable ? size * 0.10 : 0;   /* maskable 留安全边 */
  const cv = canvas(size);
  /* 满底：maskable 用全幅底色，普通图标用圆角 */
  if (opts.maskable) roundRect(cv, 0, 0, size, size, 0, BG);
  else roundRect(cv, 0, 0, size, size, size * 0.22, BG);

  const inner = size - pad * 2;
  const u = inner / 512;                         /* 以 512 设计稿为基准缩放 */
  const ox = pad, oy = pad;
  const X = (v) => ox + v * u, Y = (v) => oy + v * u, S = (v) => v * u;

  /* 四条 K 线：影线 + 实体 */
  const bars = [
    { x: 118, top: 250, bot: 352, body: [268, 330], tone: DOWN },
    { x: 208, top: 196, bot: 300, body: [214, 282], tone: UP },
    { x: 298, top: 150, bot: 262, body: [172, 240], tone: DOWN },
    { x: 388, top: 104, bot: 214, body: [126, 190], tone: UP }
  ];
  bars.forEach((b) => {
    line(cv, X(b.x), Y(b.top), X(b.x), Y(b.bot), S(9), b.tone);
    roundRect(cv, X(b.x - 22), Y(b.body[0]), S(44), S(b.body[1] - b.body[0]), S(8), b.tone);
  });
  /* 上扬折线 */
  line(cv, X(104), Y(330), X(196), Y(286), S(10), INK);
  line(cv, X(196), Y(286), X(288), Y(232), S(10), INK);
  line(cv, X(288), Y(232), X(392), Y(146), S(10), INK);
  return cv.px;
}

function write(name, size, maskable) {
  const px = drawIcon(size, { maskable });
  fs.writeFileSync(path.join(OUT, name), encodePng(size, size, px));
  console.log('✓', name, size + '×' + size);
}

write('icon-192.png', 192, false);
write('icon-512.png', 512, false);
write('icon-maskable-512.png', 512, true);
