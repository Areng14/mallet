/** The small program an AI app starts. It speaks MCP on one side and passes each call to the open Mallet window on the other. */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { lean } from '../src/mcp/schema';
import { ABOUT, TOOLS } from '../src/mcp/tools';

const data = process.env.MALLET_DATA ?? path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Mallet');
const OFF = 'Mallet is not reachable. Ask the user to open Mallet and turn on "Let AI apps connect" in Settings, AI apps (Ctrl+,). Then call the tool again.';
type Result = { content: { type: string; [k: string]: unknown }[]; isError?: boolean };
let link: Promise<net.Socket> | null = null, next = 1;
const waiting = new Map<number, { done(r: Result): void; fail(e: Error): void }>();

function connect(): Promise<net.Socket> {
  return link ??= new Promise<net.Socket>((done, fail) => {
    let at: { port: number; secret: string };
    try { at = JSON.parse(readFileSync(path.join(data, 'mcp.json'), 'utf8')); } catch { fail(new Error(OFF)); return; }
    const s = net.connect({ host: '127.0.0.1', port: at.port });
    let parts: Buffer[] = [], ready = false;
    s.setNoDelay(true); s.unref();
    s.on('connect', () => s.write(JSON.stringify({ secret: at.secret, name: server.getClientVersion()?.name.slice(0, 100) }) + '\n'));
    s.on('error', () => s.destroy());
    s.on('close', () => { link = null; fail(new Error(OFF)); for (const w of waiting.values()) w.fail(new Error('Mallet closed or turned the connection off before it answered.')); waiting.clear(); });
    const line = (t: string) => {
      const m = JSON.parse(t);
      if (!ready) { if (m.ok) { ready = true; done(s); } else s.destroy(); return; }
      const w = waiting.get(m.id); waiting.delete(m.id); w?.done(m.result);
    };
    s.on('data', (d: Buffer) => { let at = 0; for (let i = d.indexOf(10); i >= 0; i = d.indexOf(10, at)) { parts.push(d.subarray(at, i)); const t = Buffer.concat(parts).toString('utf8'); parts = []; at = i + 1; line(t); } if (at < d.length) parts.push(d.subarray(at)); });
  }).catch((e) => { link = null; throw e; });
}
async function call(tool: string, args: unknown): Promise<Result> {
  const s = await connect(), id = next++, line = JSON.stringify({ id, tool, args }) + '\n';
  // Mallet hangs up on more than 16 MB at once, which would also end the other calls.
  if (Buffer.byteLength(line) > 16e6) throw new Error('That is too much for one call. Send less than 16 MB at a time, or put it in a file and give its path.');
  return new Promise((done, fail) => { waiting.set(id, { done, fail }); s.write(line); });
}

const server = new Server({ name: 'mallet', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: ABOUT });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.map(({ name, description, input, reads }) => ({ name, description, inputSchema: lean(input) as { type: 'object' }, annotations: { readOnlyHint: !!reads, destructiveHint: name === 'delete' || name === 'save', openWorldHint: false } })) }));
server.setRequestHandler(CallToolRequestSchema, async (r) => {
  try { return await call(r.params.name, r.params.arguments ?? {}); } catch (e) { return { isError: true, content: [{ type: 'text', text: (e as Error).message }] }; }
});
// Connecting early lets Mallet show who is there before the first call.
const look = () => { if (!link) connect().catch(() => {}); };
server.oninitialized = () => { look(); setInterval(look, 4000).unref(); };
// By default more than 10 MB ends this program, and the app loses every tool.
void server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 128 * 1024 * 1024 }));
process.stdin.on('end', () => process.exit(0));
