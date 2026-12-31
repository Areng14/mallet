import { expect, test } from 'vitest';
import { Doc, newEntity } from '../src/core/doc';
import { childrenOf } from '../src/core/family';
const ent = (name: string, parent?: string) => newEntity([['classname', 'info_target'], ['targetname', name], ['origin', '0 0 0'], ...(parent ? [['parentname', parent] as [string, string]] : [])]);
test('children come with their parent, and theirs with them, once and without loops', () => {
  const d = new Doc(); let u: number[] = [];
  d.edit('add', (t) => { u = [ent('a'), ent('b', 'A'), ent('c', 'b,muzzle'), ent('x'), ent('l1', 'l2'), ent('l2', 'l1'), ent('s', 's')].map((e) => t.add(e).uid); });
  const [a, b, c, x, l1, l2, s] = u;
  expect([...childrenOf(d, [a])].sort()).toEqual([b, c].sort()); expect(childrenOf(d, [x]).size).toBe(0); expect([...childrenOf(d, [l1])]).toEqual([l2]); expect(childrenOf(d, [s]).size).toBe(0);
  expect([...childrenOf(d, [a, b])]).toEqual([c]); expect(childrenOf(d, [a], (k) => k === b).size).toBe(0);
});
