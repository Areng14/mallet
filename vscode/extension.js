// Starts Mallet's script server and passes its answers to the editor. It has no dependencies.
const vscode = require('vscode');
const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');

const LANG = 'squirrel', PICK = { language: LANG };
let link = null, marks, out, stops = [], tries = 0;

/** One running server. */
class Link {
  constructor(program, args, env) {
    this.next = 1; this.waiting = new Map(); this.held = Buffer.alloc(0); this.done = false;
    this.proc = spawn(program, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout.on('data', (b) => this.take(b)); this.proc.stderr.on('data', (b) => out.append(String(b)));
    this.proc.stdin.on('error', () => {}); this.proc.on('error', (e) => this.end(e.message)); this.proc.on('exit', (c) => this.end(`The server stopped with code ${c}.`));
  }
  end(why) {
    if (this.done) return; this.done = true; for (const w of this.waiting.values()) w(null); this.waiting.clear(); if (link !== this) return;
    link = null; marks.clear(); out.appendLine(why);
    // It starts again by itself a few times, but not forever.
    if (++tries <= 3) setTimeout(start, 1000 * tries); else vscode.window.showErrorMessage('The Mallet script server keeps stopping. Its messages are in the Output panel, under Mallet.');
  }
  write(m) { if (this.done) return; const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); this.proc.stdin.write(`Content-Length: ${b.length}\r\n\r\n`); this.proc.stdin.write(b); }
  tell(method, params) { this.write({ method, params }); }
  ask(method, params, token) {
    if (this.done) return Promise.resolve(null);
    const id = this.next++; return new Promise((done) => { this.waiting.set(id, done); token?.onCancellationRequested(() => { this.waiting.delete(id); done(null); }); this.write({ id, method, params }); });
  }
  take(b) {
    this.held = Buffer.concat([this.held, b]);
    for (;;) {
      const h = this.held.indexOf('\r\n\r\n'); if (h < 0) return;
      const n = Number(/content-length:\s*(\d+)/i.exec(this.held.toString('latin1', 0, h))?.[1] ?? 0), end = h + 4 + n; if (this.held.length < end) return;
      const text = this.held.toString('utf8', h + 4, end); this.held = this.held.subarray(end);
      try { this.got(JSON.parse(text)); } catch (e) { out.appendLine(String(e)); }
    }
  }
  got(m) {
    if (m.method === 'textDocument/publishDiagnostics') { tries = 0; marks.set(vscode.Uri.parse(m.params.uri), m.params.diagnostics.map((d) => { const x = new vscode.Diagnostic(range(d.range), d.message, d.severity - 1); x.source = d.source; return x; })); return; }
    if (m.id === undefined || m.method) return;
    const w = this.waiting.get(m.id); this.waiting.delete(m.id); if (m.error) out.appendLine(m.error.message); w?.(m.error ? null : m.result);
  }
  stop() { this.done = true; for (const w of this.waiting.values()) w(null); this.waiting.clear(); this.done = false; this.write({ id: this.next++, method: 'shutdown' }); this.tell('exit'); this.done = true; const p = this.proc, t = setTimeout(() => p.kill(), 2000); p.on('exit', () => clearTimeout(t)); }
}
const range = (r) => new vscode.Range(r.start.line, r.start.character, r.end.line, r.end.character);
const place = (doc, at) => ({ textDocument: { uri: doc.uri.toString() }, position: { line: at.line, character: at.character } });
const ours = (doc) => doc.languageId === LANG && doc.uri.scheme === 'file';
const opened = (doc) => { if (link && ours(doc)) link.tell('textDocument/didOpen', { textDocument: { uri: doc.uri.toString(), languageId: LANG, version: doc.version, text: doc.getText() } }); };

async function start() {
  if (link || !vscode.workspace.isTrusted) return;
  const set = vscode.workspace.getConfiguration('mallet'), file = set.get('server'), node = set.get('node');
  if (!file || !existsSync(file)) {
    const go = await vscode.window.showWarningMessage(file ? 'The Mallet script server is not at the path in the settings.' : 'Set the path of the Mallet script server to check scripts.', 'Open Settings');
    if (go) vscode.commands.executeCommand('workbench.action.openSettings', 'mallet.server');
    return;
  }
  const mine = link = new Link(node || process.execPath, [file], node ? process.env : { ...process.env, ELECTRON_RUN_AS_NODE: '1' });
  await mine.ask('initialize', { processId: process.pid, rootUri: null, capabilities: {} });
  if (link !== mine) return;
  mine.tell('initialized', {}); vscode.workspace.textDocuments.forEach(opened);
}
function stop() { const l = link; link = null; marks?.clear(); l?.stop(); }

exports.activate = (ctx) => {
  marks = vscode.languages.createDiagnosticCollection('mallet'); out = vscode.window.createOutputChannel('Mallet');
  const again = () => { stop(); tries = 0; return start(); };
  stops = [marks, out,
    vscode.commands.registerCommand('mallet.restart', again),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('mallet')) again(); }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => start()),
    vscode.workspace.onDidOpenTextDocument(opened),
    vscode.workspace.onDidChangeTextDocument((e) => { if (link && ours(e.document) && e.contentChanges.length) link.tell('textDocument/didChange', { textDocument: { uri: e.document.uri.toString(), version: e.document.version }, contentChanges: [{ text: e.document.getText() }] }); }),
    vscode.workspace.onDidCloseTextDocument((d) => { if (link && ours(d)) link.tell('textDocument/didClose', { textDocument: { uri: d.uri.toString() } }); }),
    vscode.languages.registerCompletionItemProvider(PICK, { provideCompletionItems: async (doc, at, token) => {
      const r = await link?.ask('textDocument/completion', place(doc, at), token); if (!r) return null;
      return new vscode.CompletionList(r.items.map((x) => { const i = new vscode.CompletionItem(x.label, x.kind - 1); i.detail = x.detail; i.documentation = x.documentation; i.sortText = x.sortText; i.filterText = x.filterText; i.insertText = x.textEdit.newText; i.range = range(x.textEdit.range); return i; }), r.isIncomplete);
    } }, '"', '.', '!', '@'),
    vscode.languages.registerHoverProvider(PICK, { provideHover: async (doc, at, token) => {
      const r = await link?.ask('textDocument/hover', place(doc, at), token); if (!r) return null;
      return new vscode.Hover(r.contents.map((c) => typeof c === 'string' ? new vscode.MarkdownString(c) : new vscode.MarkdownString().appendCodeblock(c.value, c.language)), range(r.range));
    } }),
    vscode.languages.registerDefinitionProvider(PICK, { provideDefinition: async (doc, at, token) => { const r = await link?.ask('textDocument/definition', place(doc, at), token); return r ? new vscode.Location(vscode.Uri.parse(r.uri), range(r.range)) : null; } }),
  ];
  ctx.subscriptions.push(...stops); return start();
};
exports.deactivate = stop;
