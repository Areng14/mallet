// Turns the drawings into icons: electron/icon.ico for Mallet, and one for each compile tool. Uses Edge to draw.
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import path from 'node:path';
const dir = import.meta.dirname, b = await chromium.launch({ channel: 'msedge' }), p = await b.newPage(), rows = [];
for (const [name, out] of [['mallet', 'electron'], ['mbsp', 'compiler/bsp'], ['mvis', 'compiler/vis'], ['mray', 'compiler/rad']]) {
  const pics = [];
  for (const n of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
    const svg = fs.readFileSync(path.join(dir, name + (n <= 32 ? '-small.svg' : '.svg')), 'utf8');
    await p.setViewportSize({ width: n, height: n }); await p.setContent(`<style>body{margin:0}svg{display:block;width:${n}px;height:${n}px}</style>${svg}`);
    pics.push([n, await p.screenshot({ omitBackground: true })]);
  }
  let at = 6 + 16 * pics.length; const head = Buffer.alloc(at); head.writeUInt16LE(1, 2); head.writeUInt16LE(pics.length, 4);
  pics.forEach(([n, d], i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = n % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(d.length, o + 8); head.writeUInt32LE(at, o + 12); at += d.length; });
  fs.writeFileSync(path.join(dir, '../..', out, 'icon.ico'), Buffer.concat([head, ...pics.map((x) => x[1])]));
  const img = pics.map(([, d]) => `<img src="data:image/png;base64,${d.toString('base64')}">`).join(' ');
  rows.push((c) => `<div style="background:${c};padding:20px;display:flex;gap:16px;align-items:center">${img}</div>`);
}
const show = async (l, file) => { await p.setViewportSize({ width: 860, height: 296 * 2 * l.length }); await p.setContent(`<body style="margin:0">${l.map((r) => r('#1b1c1f') + r('#e9eaec')).join('')}`); await p.screenshot({ path: path.join(dir, file) }); };
await show(rows.slice(0, 1), 'mallet.png'); await show(rows.slice(1), 'tools.png'); await b.close();
