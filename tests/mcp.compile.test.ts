import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { GAME, letIn, type Rig, rig } from './mcp.util';

// This one writes into the game's own folder, so it only runs when asked for.
describe.skipIf(!GAME || !process.env.MALLET_COMPILE)('A real compile', () => {
  test('finds a leak, and passes once it is closed', async () => {
    const g = path.dirname(GAME!), dir = path.join(path.dirname(g), 'sdk_content', 'maps', 'mallet_mcp_test'), bsp = path.join(g, 'maps', 'leaky_ai.bsp');
    expect(existsSync(dir) || existsSync(bsp), 'left over from something else').toBe(false);
    mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, 'leaky.vmf'), 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n');
    let r: Rig | null = null;
    try {
      r = await rig(path.join(dir, 'leaky.vmf')); await letIn(r); await r.page.keyboard.press('Escape');
      const run = async (q: string) => { let x = await r!.call('compile', { quality: q }); while (x.json?.running) x = await r!.call('compile', { action: 'status' }); return x.json; };
      const room = (await r.call('build_room', { min: [0, 0, 0], max: [256, 256, 128], light: true, player_start: true })).json;
      await r.call('delete', { target: room.objects[5].id }); const leak = await run('check'); expect(leak).toMatchObject({ leaks: true }); expect(leak.leak.path.length).toBeGreaterThan(1);
      await r.call('undo'); expect(await run('fast')).toMatchObject({ ok: true, leaks: false }); expect(existsSync(bsp)).toBe(true); expect(readdirSync(dir)).toEqual(['leaky.vmf']); { const b = readFileSync(bsp); expect([8, 53].filter((l) => b.readUInt32LE(8 + l * 16 + 4)).map((l) => b.readUInt32LE(8 + l * 16 + 8)), 'light data as vrad marks it').not.toContain(0); }
      const go = async (a: object) => { let x = await r!.call('compile', a); while (x.json?.running) x = await r!.call('compile', { action: 'status' }); return x; };
      await r.call('create', { items: [{ class: 'logic_relay', name: 'late_relay', at: [100, 100, 40] }] }); const e = await go({ only_entities: true }); expect(e.json, e.text).toMatchObject({ ok: true, play_with: expect.stringMatching(/map leaky_ai$/) }); expect(readFileSync(bsp, 'latin1')).toMatch(/late_relay/); expect(readdirSync(dir)).toEqual(['leaky.vmf']);
      const v = await go({ lighting: 'full', lighting_look: 'valve' }); expect(v.json, v.text).toMatchObject({ ok: true }); expect((await go({ lighting: 'fast', lighting_look: 'valve' })).text).toMatch(/goes with full/);
      await r.call('build_room', { min: [512, 0, 0], max: [768, 256, 128] }); expect((await go({ only_entities: true })).text).toMatch(/Brushes changed/);
    } finally { await r?.close(); rmSync(dir, { recursive: true, force: true }); rmSync(bsp, { force: true }); if (r) rmSync(r.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  }, 180000);
});
