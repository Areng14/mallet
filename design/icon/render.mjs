// Turns mallet.svg into electron/icon.ico. Uses Edge to draw.
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import path from 'node:path';
const dir = import.meta.dirname, b = await chromium.launch({ channel: 'msedge' }), p = await b.newPage(), pics = [];
for (const n of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
  const svg = fs.readFileSync(path.join(dir, n <= 32 ? 'mallet-small.svg' : 'mallet.svg'), 'utf8');
  await p.setViewportSize({ width: n, height: n }); await p.setContent(`<style>body{margin:0}svg{display:block;width:${n}px;height:${n}px}</style>${svg}`);
  pics.push([n, await p.screenshot({ omitBackground: true })]);
}
let at = 6 + 16 * pics.length; const head = Buffer.alloc(at); head.writeUInt16LE(1, 2); head.writeUInt16LE(pics.length, 4);
pics.forEach(([n, d], i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = n % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(d.length, o + 8); head.writeUInt32LE(at, o + 12); at += d.length; });
fs.writeFileSync(path.join(dir, '../../electron/icon.ico'), Buffer.concat([head, ...pics.map((x) => x[1])]));
const img = pics.map(([n, d]) => `<img src="data:image/png;base64,${d.toString('base64')}">`).join(' '), row = (c) => `<div style="background:${c};padding:20px;display:flex;gap:16px;align-items:center">${img}</div>`;
await p.setViewportSize({ width: 860, height: 600 }); await p.setContent(`<body style="margin:0">${row('#1b1c1f')}${row('#e9eaec')}`); await p.screenshot({ path: path.join(dir, 'mallet.png') }); await b.close();
