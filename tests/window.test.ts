import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { limitsOfBsp } from '../src/core/limits';
import { GAME, letIn, type Rig, rig } from './mcp.util';

describe.skipIf(!GAME)('The window', () => {
  let r: Rig, dir = '';
  beforeAll(async () => { dir = mkdtempSync(path.join(tmpdir(), 'mallet-win-')); writeFileSync(path.join(dir, 'w.vmf'), 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n'); r = await rig(path.join(dir, 'w.vmf')); await letIn(r); await r.page.keyboard.press('Escape'); }, 60000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const ok = async (t: string, a: object) => { const x = await r.call(t, a); expect(x.error, x.text).toBe(false); return x.json; };

  test('overlays fall with their brush, in one undo step', async () => {
    await ok('create', { items: [{ min: [0, 0, -16], max: [512, 512, 0], material: 'dev/dev_measuregeneric01' }] });
    const b = (await ok('create', { items: [{ min: [64, 64, 96], max: [128, 128, 128], material: 'dev/dev_measuregeneric01' }] })).objects[0].id;
    const side = (await ok('inspect', { target: b })).faces.find((f: any) => f.faces === 'top').side;
    const o = (await ok('create', { items: [{ class: 'info_overlay', at: [96, 96, 128], keys: { material: 'signage/signage_exit', sides: String(side), BasisOrigin: '96 96 128', BasisU: '1 0 0', BasisV: '0 1 0', BasisNormal: '0 0 1', uv0: '-8 -8 0', uv1: '-8 8 0', uv2: '8 8 0', uv3: '8 -8 0' } }] })).objects[0].id;
    const x = await r.page.evaluate(async ([b, o]) => {
      const ed = (window as any).ed, d = ed.doc, by = (id: number) => [...d.objects.values()].find((x: any) => x.id === id) as any, z = () => Number(by(o).keys.find(([k]: string[]) => k.toLowerCase() === 'origin')[1].split(' ')[2]);
      d.select([by(b).uid]); const n = d.lastStep; await ed.falling.start(); for (let i = 0; i < 400 && ed.falling.on; i++) await new Promise((f) => setTimeout(f, 50));
      const after = z(), top = ed.bounds([by(b).uid]).max[2], steps = d.lastStep !== n ? 1 : 0; d.undo(); return { after, top, steps, back: z() };
    }, [b, o]);
    expect(x.after).toBeCloseTo(x.top, 1); expect(x.after).toBeLessThan(40); expect(x).toMatchObject({ steps: 1, back: 128 });
  }, 60000);
  test('a model with its origin in the middle is placed on the floor', async () => {
    const x = await r.page.evaluate(async () => {
      const ed = (window as any).ed, m = 'models/props/metal_box.mdl', t = ed.tools.entity; for (let i = 0; i < 200 && !ed.lib.model(m); i++) await new Promise((f) => setTimeout(f, 50));
      ed.prefs.entClass = 'prop_physics'; t.model = m; const was = ed.pick; ed.pick = () => ({ normal: [0, 0, 1], point: [300, 300, 0] }); try { t.up({ vp: { flat: false }, shift: false }); } finally { ed.pick = was; }
      const b = ed.bounds([...ed.doc.selection]); ed.doc.undo(); return [b.min[2], b.max[2]];
    });
    expect(Math.abs(x[0])).toBeLessThan(0.1); expect(x[1]).toBeGreaterThan(20);
  }, 30000);
  test('sprinkled props lean with sculpted ground', async () => {
    const x = await r.page.evaluate(async () => {
      const ed = (window as any).ed, d = ed.doc, m = 'models/props/metal_box.mdl', s = [...d.objects.values()].find((o: any) => o.kind === 'solid') as any, i = s.sides.findIndex((q: any) => q.plane.every((p: number[]) => p[2] === 0));
      const w = 9, sides = s.sides.map((q: any, k: number) => (k === i ? { ...q, disp: { power: 3, start: [0, 0, 0], elevation: 0, flags: '0', subdiv: '0', normals: Array(w * w).fill([0, 0, 1]), distances: Array.from({ length: w * w }, (_, j) => (j % w) * 64), offsets: Array(w * w).fill([0, 0, 0]), offsetNormals: Array(w * w).fill([0, 0, 1]), alphas: Array(w * w).fill(0), tags: Array(2 * 8 * 8).fill(9), extra: [] } } : q));
      d.edit('slope', (t: any) => t.set({ ...s, sides })); const h = ed.rayDisp([256, 256, 2000], [0, 0, -1], d.objects.get(s.uid));
      ed.prefs.sprinkle = { ...ed.prefs.sprinkle, models: [m], lean: true, turn: false, radius: 100, gap: 60 }; const t = ed.tools.sprinkle, had = new Set(d.objects.keys()); t.near = t.solids(); t.spots = []; t.at = { p: h.point, n: h.normal }; t.stroke = 1; t.dab(false);
      const key = (e: any, k: string) => e.keys.find((q: string[]) => q[0] === k)[1].split(' ').map(Number), l = [...d.objects.values()].filter((o: any) => !had.has(o.uid)) as any[];
      return { lean: h.lean, flat: h.normal, tilt: l.map((e) => { const [p, , q] = key(e, 'angles').map((v: number) => v * Math.PI / 180); return Math.cos(p) * Math.cos(q); }) };
    });
    // The ground climbs 512 units over 512.
    expect(x.flat).toEqual([0, 0, 1]); expect(x.lean[2]).toBeCloseTo(Math.SQRT1_2, 2); expect(x.tilt.length).toBeGreaterThan(0); for (const t of x.tilt) expect(t).toBeCloseTo(Math.SQRT1_2, 1);
  }, 30000);
  test('Coarse makes terrain with light samples that fit', async () => {
    await ok('create', { items: [{ min: [0, 2000, 0], max: [4096, 2512, 16], material: 'dev/dev_measuregeneric01' }] });
    await r.page.evaluate(() => { const ed = (window as any).ed, s = [...ed.doc.objects.values()].at(-1) as any, side = s.sides.findIndex((q: any) => q.plane.every((p: number[]) => p[2] === 16)); ed.setTool('face'); ed.tools.face.faces = [{ uid: s.uid, side }]; ed.setTool('sculpt'); });
    // The panel is a page of its own when it is out of the window.
    let go = null; for (let i = 0; i < 50 && !go; i++) { for (const w of r.app.windows()) { const b = w.getByRole('button', { name: 'Coarse', exact: true }); if (await b.count()) go = b; } await r.page.waitForTimeout(100); }
    expect(go).toBeTruthy(); await go!.click({ timeout: 4000 });
    expect(await r.page.evaluate(() => { const s = ([...(window as any).ed.doc.objects.values()].at(-1) as any).sides.find((q: any) => q.disp); return [s.disp.power, s.lightmap]; })).toEqual([2, 41]);
  }, 30000);
  test('compiled maps can be read, and nothing outside the maps folder', async () => {
    const read = (f: string) => r.page.evaluate((f) => (window as any).api.read(f).then((b: any) => b && [...b.slice(0, 1036)]), f), b = await read('maps/sp_a1_intro1.bsp');
    expect(limitsOfBsp(Uint8Array.from(b))).toBeTruthy(); expect(await read('maps/none_here.bsp')).toBeNull(); expect(await read('maps/../maps/sp_a1_intro1.bsp')).toBeNull();
  });
});
