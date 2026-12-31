import { expect, test } from 'vitest';
import { Doc } from '../src/core/doc';
import { playQuotes } from '../src/core/quotes';

const map = (v: string, p: string) => `versioninfo\n{\n\t"mapversion" "1"\n}\nworld\n{\n\t"id" "1"\n\t"classname" "worldspawn"\n}\nentity\n{\n\t"id" "2"\n\t"classname" "game_text"\n\t"message" "${v}"\n\t"origin" "0 0 0"\n\tconnections\n\t{\n\t\t"OnUser1" "!self\x1bRunScriptCode\x1b${p}\x1b0\x1b-1"\n\t}\n}\n`;
test('quotes are real while editing and safe in the file', () => {
  const d = Doc.load(map('say `hi`', 'print(`a, b`)')), e = d.entities()[0];
  expect(e.keys.find(([k]) => k === 'message')![1]).toBe('say "hi"'); expect(e.outputs[0].param).toBe('print("a, b")');
  const t = d.text(); expect(t).toContain('"message" "say `hi`"'); expect(t).toContain('print(`a, b`)');
  for (const l of t.split('\n').filter((x) => x.includes('"'))) expect(l.split('"').length - 1).toBe(4);
  expect(Doc.load(t).text()).toBe(t);
});
test('a compiled map runs code with quotes from a script file', () => {
  const l = (...p: string[]) => `"OnUser1" "${p.join('\x1b')}"\n`, code = 'SendToConsole(`say hi, you`)';
  const r = playQuotes(`{\n"message" "say \`hi\`"\n${l('!self', 'RunScriptCode', code, '0', '-1')}${l('x', 'RunScriptCode', code, '2', '1')}${l('x', 'RunScriptCode', 'Plain()', '0', '-1')}${l('x', 'RunScriptCode', 'f(activator, `a`)', '0', '-1')}}\n`, 'My Map');
  expect(r.files).toEqual([{ name: 'mallet/my_map_1', code: 'SendToConsole("say hi, you")' }, { name: 'mallet/my_map_2', code: 'f(activator, "a")' }]);
  expect(r.text).toContain(`"message" "say ''hi''"`); expect(r.text).toContain(l('!self', 'RunScriptFile', 'mallet/my_map_1', '0', '-1')); expect(r.text).toContain(l('x', 'RunScriptFile', 'mallet/my_map_1', '2', '1')); expect(r.text).toContain('Plain()');
  expect(r.text).not.toContain('`'); expect(r.unsure).toHaveLength(1);
});
