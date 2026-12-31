import { expect, test } from 'vitest';
import { findProblems } from '../src/core/check';
import { Doc } from '../src/core/doc';
import { type Entity, keyOf } from '../src/core/model';


const env = { fgd: null, hasMaterial: () => true, hasModel: () => true, missingInstance: () => false };
const side = (p: string, u: string, v: string) => `side { "plane" "${p}" "material" "DEV/X" "uaxis" "[${u} 0] 0.25" "vaxis" "[${v} 0] 0.25" }`;
const WALL = `world { "classname" "worldspawn" solid { "id" "2" ${side('(0 0 128) (16 0 128) (16 -128 128)', '1 0 0', '0 -1 0')} ${side('(0 -128 0) (16 -128 0) (16 0 0)', '1 0 0', '0 -1 0')} ${side('(0 0 128) (0 -128 128) (0 -128 0)', '0 1 0', '0 0 -1')} ${side('(16 0 0) (16 -128 0) (16 -128 128)', '0 1 0', '0 0 -1')} ${side('(16 0 128) (0 0 128) (0 0 0)', '1 0 0', '0 0 -1')} ${side('(16 -128 0) (0 -128 0) (0 -128 128)', '1 0 0', '0 0 -1')} } }`;
const open = (yaw: number) => Doc.load(`${WALL} entity { "id" "9" "classname" "prop_indicator_panel" "origin" "0 -64 64" "angles" "0 ${yaw} 0" }`);
const said = (d: Doc) => findProblems(d, env).filter((p) => p.text.includes('faces into the wall'));

test('a panel turned into its wall is found, and can be turned around', () => {
  expect(said(open(180))).toEqual([]);
  const d = open(0), [p] = said(d); expect(p).toBeTruthy(); p.fix!.run();
  expect(keyOf([...d.objects.values()].find((o) => o.kind === 'entity') as Entity, 'angles')).toBe('0 180 0'); expect(said(d)).toEqual([]);
});
