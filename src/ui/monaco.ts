/** The code editor's own setup: which parts of Monaco are used, how scripts are colored, and what Mallet knows about them. Loaded with the first script. */
import { editor, languages, MarkerSeverity, Range, Uri } from 'monaco-editor/editor/editor.api';
import 'monaco-editor/features/bracketMatching/register'; import 'monaco-editor/features/caretOperations/register'; import 'monaco-editor/features/clipboard/register'; import 'monaco-editor/features/codeAction/register';
import 'monaco-editor/features/codeEditor/register'; import 'monaco-editor/features/codicon/register'; import 'monaco-editor/features/comment/register'; import 'monaco-editor/features/contextmenu/register'; import 'monaco-editor/features/cursorUndo/register';
import 'monaco-editor/features/dnd/register'; import 'monaco-editor/features/documentSymbols/register'; import 'monaco-editor/features/find/register'; import 'monaco-editor/features/folding/register'; import 'monaco-editor/features/gotoError/register';
import 'monaco-editor/features/gotoLine/register'; import 'monaco-editor/features/gotoSymbol/register'; import 'monaco-editor/features/hover/register'; import 'monaco-editor/features/indentation/register'; import 'monaco-editor/features/lineSelection/register';
import 'monaco-editor/features/linesOperations/register'; import 'monaco-editor/features/longLinesHelper/register'; import 'monaco-editor/features/multicursor/register'; import 'monaco-editor/features/quickCommand/register'; import 'monaco-editor/features/quickOutline/register';
import 'monaco-editor/features/readOnlyMessage/register'; import 'monaco-editor/features/smartSelect/register'; import 'monaco-editor/features/snippet/register'; import 'monaco-editor/features/stickyScroll/register'; import 'monaco-editor/features/suggest/register';
import 'monaco-editor/features/toggleTabFocusMode/register'; import 'monaco-editor/features/tokenization/register'; import 'monaco-editor/features/wordHighlighter/register'; import 'monaco-editor/features/wordOperations/register';
// Monaco's own list of parts leaves these out.
import 'monaco-editor/editor/common/standaloneStrings'; import 'monaco-editor/editor/contrib/suggest/browser/suggestController'; import 'monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands'; import 'monaco-editor/editor/contrib/gotoError/browser/markerSelectionStatus';
import { GLOBALS, VALUES } from '../script/api';
import { check, complete, definition, functionsOf, hover, type ItemKind, type MapInfo, type ScriptProblem } from '../script/check';
import { KEYWORDS } from '../script/lang';

export { editor, Range, Uri };
(self as unknown as { MonacoEnvironment: object }).MonacoEnvironment = { getWorker: () => new Worker(new URL('./code.worker.ts', import.meta.url), { type: 'module' }) };

/** What an open script needs to be understood. */
export interface About { info: MapInfo; /** Its name inside scripts/vscripts. */ path: string; onEntity(name: string): void; onOpen(path: string, offset: number): void; probs: ScriptProblem[] }
export const ABOUT = new WeakMap<editor.ITextModel, About>();
type Model = editor.ITextModel;
const span = (m: Model, from: number, to: number) => Range.fromPositions(m.getPositionAt(from), m.getPositionAt(to)), NUT = 'squirrel';
/** Text that is shown as it is, with nothing in it read as formatting. */
const plain = (s: string) => s.replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, '\\$&').replace(/\n/g, '  \n');

languages.register({ id: NUT, extensions: ['.nut'] }); languages.register({ id: 'keyvalues', extensions: ['.vmt', '.txt', '.cfg'] });
languages.setLanguageConfiguration(NUT, {
  comments: { lineComment: '//', blockComment: ['/*', '*/'] }, brackets: [['{', '}'], ['[', ']'], ['(', ')']],
  autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '"', close: '"', notIn: ['string', 'comment'] }], surroundingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '"', close: '"' }],
});
languages.setMonarchTokensProvider(NUT, {
  words: KEYWORDS, own: [...GLOBALS.keys(), ...VALUES.map((v) => v.name)],
  tokenizer: {
    root: [[/[a-zA-Z_]\w*/, { cases: { '@words': 'keyword', '@own': 'own', '@default': 'identifier' } }], [/(\/\/|#).*$/, 'comment'], [/\/\*/, 'comment', '@note'], [/@"/, 'string', '@long'], [/"([^"\\]|\\.)*("|\\?$)/, 'string'], [/'(\\x[0-9a-fA-F]+|\\.|[^'\\])'/, 'number'], [/0[xX][0-9a-fA-F]+/, 'number'], [/\d+(\.\d*)?([eE][-+]?\d+)?/, 'number'], [/[{}()[\]]/, '@brackets']],
    note: [[/[^*]+/, 'comment'], [/\*\//, 'comment', '@pop'], [/\*/, 'comment']], long: [[/[^"]+/, 'string'], [/""/, 'string'], [/"/, 'string', '@pop']],
  },
});
languages.setLanguageConfiguration('keyvalues', { comments: { lineComment: '//' }, brackets: [['{', '}']], autoClosingPairs: [{ open: '{', close: '}' }, { open: '"', close: '"', notIn: ['string', 'comment'] }] });
languages.setMonarchTokensProvider('keyvalues', { tokenizer: { root: [[/\/\/.*$/, 'comment'], [/"[^"]*("|$)/, 'string'], [/-?\d+(\.\d+)?\b/, 'number'], [/[{}]/, '@brackets']] } });

const K = languages.CompletionItemKind, KIND: Record<ItemKind, languages.CompletionItemKind> = { entity: K.Constant, input: K.Method, output: K.Event, function: K.Function, class: K.Class, variable: K.Variable, constant: K.Constant, word: K.Keyword, script: K.File, property: K.Property };
languages.registerCompletionItemProvider(NUT, {
  triggerCharacters: ['"', '.', '!', '@'],
  provideCompletionItems(m, pos) {
    const a = ABOUT.get(m), at = m.getOffsetAt(pos), text = m.getValue(), c = a && complete(text, at, a.info, a.path); if (!c || (c.items.length === 1 && c.items[0].name === text.slice(c.from, at))) return { suggestions: [] };
    const insert = span(m, c.from, at), replace = span(m, c.from, Math.max(at, c.to));
    return { incomplete: true, suggestions: c.items.slice(0, 1000).map((x, i) => ({ label: x.detail ? { label: x.name, description: x.detail } : x.name, kind: KIND[x.kind], insertText: x.name, filterText: x.name, sortText: String(i).padStart(5, '0'), documentation: x.help, range: { insert, replace } })) };
  },
});
languages.registerHoverProvider(NUT, { provideHover(m, pos) { const a = ABOUT.get(m), h = a && hover(m.getValue(), m.getOffsetAt(pos), a.info, a.path); return h ? { range: span(m, h.from, h.to), contents: [{ value: '```squirrel\n' + h.code + '\n```' }, ...(h.text ? [{ value: plain(h.text) }] : [])] } : null; } });
languages.registerDocumentSymbolProvider(NUT, { provideDocumentSymbols: (m) => functionsOf(m.getValue()).map((f) => ({ name: f.name, detail: `(${f.params.join(', ')})`, kind: languages.SymbolKind.Function, tags: [], range: span(m, f.from, Math.max(f.to, f.end)), selectionRange: span(m, f.from, f.to) })) });
languages.registerCodeActionProvider(NUT, {
  provideCodeActions(m, r) {
    const a = ABOUT.get(m), s = m.getOffsetAt(r.getStartPosition()), e = m.getOffsetAt(r.getEndPosition());
    return { dispose() {}, actions: (a?.probs ?? []).filter((p) => p.fix !== undefined && p.from <= e && p.to >= s).map((p) => ({ title: p.fix ? `Change to ${p.fix}` : 'Remove this', kind: 'quickfix', isPreferred: true, edit: { edits: [{ resource: m.uri, versionId: m.getVersionId(), textEdit: { range: span(m, p.from, p.to), text: p.fix! } }] } })) };
  },
});

/** Places outside the script, such as an entity. Monaco only goes to text, so each gets a line of it, and opening that runs `go`. */
let there: { model: Model; go(): void } | null = null;
languages.registerDefinitionProvider(NUT, {
  provideDefinition(m, pos) {
    const a = ABOUT.get(m), at = m.getOffsetAt(pos), d = a && definition(m.getValue(), at, a.info, a.path); if (!a || !d) return null;
    if (d.kind === 'script' && d.path === a.path) return { uri: m.uri, range: span(m, d.offset, d.offset) };
    const name = d.kind === 'entity' ? d.name : d.path, uri = Uri.from({ scheme: 'mallet-go', path: '/' + d.kind + '/' + name }), text = d.kind === 'entity' ? `// Shows ${name} in the map` : `// Opens ${name}.nut`;
    if (there?.model.uri.toString() !== uri.toString()) there?.model.dispose();
    const model = editor.getModel(uri) ?? editor.createModel(text, NUT, uri); there = { model, go: () => (d.kind === 'entity' ? a.onEntity(d.name) : a.onOpen(d.path, d.kind === 'script' ? d.offset : 0)) };
    return { uri, range: new Range(1, 1, 1, 1) };
  },
});
editor.registerEditorOpener({ openCodeEditor(_from, uri) { if (uri.scheme !== 'mallet-go' || there?.model.uri.toString() !== uri.toString()) return false; there.go(); return true; } });

/** Looks a script over and marks what is wrong. */
export function look(m: Model, quiet: boolean) {
  const a = ABOUT.get(m); if (!a || m.isDisposed()) return []; a.probs = quiet ? [] : check(m.getValue(), a.info, a.path);
  editor.setModelMarkers(m, 'mallet', a.probs.map((p) => { const r = span(m, p.from, Math.max(p.to, p.from + 1)); return { ...r, startLineNumber: r.startLineNumber, startColumn: r.startColumn, endLineNumber: r.endLineNumber, endColumn: r.endColumn, message: p.text, severity: p.level === 'error' ? MarkerSeverity.Error : MarkerSeverity.Warning }; })); return a.probs;
}

/** Gives the editor the colors of the rest of the app. */
function paint() {
  const css = getComputedStyle(document.documentElement), hex = (n: string) => { const s = css.getPropertyValue('--' + n).trim(); return s.length === 4 ? '#' + [...s.slice(1)].map((c) => c + c).join('') : s; }, [bg, text, dim, accent, good, warn, bad, line, hover, soft, raise] = ['field', 'text', 'dim', 'accent', 'good', 'warn', 'bad', 'line', 'hover', 'soft', 'raise'].map(hex), rule = (token: string, c: string, fontStyle?: string) => ({ token, foreground: c.slice(1), fontStyle });
  editor.defineTheme('mallet', {
    base: document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs', inherit: true,
    rules: [rule('', text), rule('keyword', accent), rule('string', good), rule('number', warn), rule('comment', dim, 'italic'), rule('own', text, 'bold'), rule('identifier', text)],
    colors: {
      'editor.background': bg, 'editor.foreground': text, 'editorCursor.foreground': text, 'editorLineNumber.foreground': dim, 'editorLineNumber.activeForeground': text, 'editor.lineHighlightBackground': hover + '8c', 'editor.lineHighlightBorder': '#00000000', 'editor.selectionBackground': accent + '4d', 'editor.inactiveSelectionBackground': accent + '26',
      'editor.wordHighlightBackground': accent + '26', 'editor.wordHighlightStrongBackground': accent + '33', 'editor.selectionHighlightBackground': accent + '26', 'editor.findMatchBackground': accent + '66', 'editor.findMatchHighlightBackground': accent + '33', 'editorBracketMatch.background': accent + '26', 'editorBracketMatch.border': '#00000000',
      'editorError.foreground': bad, 'editorWarning.foreground': warn, 'editorIndentGuide.background1': line, 'editorIndentGuide.activeBackground1': dim, 'editorWidget.background': raise, 'editorWidget.foreground': text, 'editorWidget.border': line, 'widget.shadow': '#00000040', 'editorHoverWidget.background': raise, 'editorHoverWidget.border': line,
      'editorSuggestWidget.background': raise, 'editorSuggestWidget.border': line, 'editorSuggestWidget.foreground': text, 'editorSuggestWidget.selectedBackground': soft, 'editorSuggestWidget.selectedForeground': text, 'editorSuggestWidget.highlightForeground': accent, 'editorSuggestWidget.focusHighlightForeground': accent, 'list.hoverBackground': hover, 'list.focusBackground': soft, 'list.activeSelectionBackground': soft, 'list.activeSelectionForeground': text, 'list.highlightForeground': accent,
      'quickInput.background': raise, 'quickInput.foreground': text, 'quickInputList.focusBackground': soft, 'quickInputList.focusForeground': text, 'pickerGroup.foreground': dim, 'pickerGroup.border': line, 'input.background': bg, 'input.foreground': text, 'input.border': line, focusBorder: accent, 'inputOption.activeBackground': soft, 'inputOption.activeForeground': text, 'inputOption.activeBorder': accent,
      'menu.background': raise, 'menu.foreground': text, 'menu.border': line, 'menu.selectionBackground': hover, 'menu.selectionForeground': text, 'menu.separatorBackground': line, 'editorStickyScroll.background': bg, 'editorStickyScrollHover.background': hover, 'editorStickyScroll.border': line, 'inputValidation.infoBackground': raise, 'inputValidation.infoForeground': text, 'inputValidation.infoBorder': line, 'editorLink.activeForeground': accent, 'textLink.foreground': accent, 'editorGutter.background': bg, 'scrollbar.shadow': '#00000000',
    },
  });
  editor.setTheme('mallet');
}
paint(); new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
