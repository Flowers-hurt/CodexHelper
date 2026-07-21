'use strict';

// 把 build/icon-1024.png 缩放出的多尺寸 PNG 打包成 build/icon.ico
// （ICO 容器内嵌 PNG，Windows Vista+ 均支持）
// 依赖 macOS 自带 sips 做缩放。运行: node scripts/make-ico.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const buildDir = path.join(__dirname, '..', 'build');
const src = path.join(buildDir, 'icon-1024.png');
const sizes = [16, 24, 32, 48, 64, 128, 256];

const pngs = sizes.map((s) => {
  const p = path.join(buildDir, `ico-${s}.png`);
  execFileSync('sips', ['-z', String(s), String(s), src, '--out', p], { stdio: 'ignore' });
  return { size: s, data: fs.readFileSync(p) };
});

const headerSize = 6 + 16 * pngs.length;
let offset = headerSize;
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(pngs.length, 4);

const entries = [];
for (const { size, data } of pngs) {
  const e = Buffer.alloc(16);
  e.writeUInt8(size === 256 ? 0 : size, 0); // 0 表示 256
  e.writeUInt8(size === 256 ? 0 : size, 1);
  e.writeUInt8(0, 2);  // palette
  e.writeUInt8(0, 3);  // reserved
  e.writeUInt16LE(1, 4);  // planes
  e.writeUInt16LE(32, 6); // bpp
  e.writeUInt32LE(data.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += data.length;
  entries.push(e);
}

const out = path.join(buildDir, 'icon.ico');
fs.writeFileSync(out, Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]));
for (const s of sizes) fs.unlinkSync(path.join(buildDir, `ico-${s}.png`));
console.log('written:', out, fs.statSync(out).size, 'bytes');
