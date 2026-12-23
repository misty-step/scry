/**
 * `scry mcp`: the same MCP as at <address>/mcp, for clients that start a command. One message a line in, one a line out, and nothing else on standard output.
 * Every message is passed on as it is; only the headers the address wants are made from it.
 */
import { bytes } from '../api.ts';
import type { Run } from '../main.ts';
import { EXIT, Trouble } from '../trouble.ts';

interface Message { id?: string | number | null; method?: string; params?: { name?: string; uri?: string; _meta?: Record<string, unknown> } }
/** A header can only hold plain letters, so anything else is wrapped. */
const plain = (s: string) => (/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(s) && !/^=\?base64\?.*\?=$/.test(s) ? s : `=?base64?${Buffer.from(s, 'utf8').toString('base64')}?=`);

export async function mcp({ t, api }: Run): Promise<number> {
  const { io } = t, say = (message: unknown) => io.out.write(JSON.stringify(message) + '\n'), running = new Set<Promise<void>>(); let version = '', session = '', left = '';
  const pass = async (line: string) => {
    let m: Message | Message[]; try { m = JSON.parse(line); } catch { say({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'That line is not JSON.' } }); return; }
    const one = Array.isArray(m) ? undefined : m, wants = [m].flat().filter((x) => x.id !== undefined && x.method), spoken = one?.params?._meta?.['io.modelcontextprotocol/protocolVersion'], name = one?.params?.name ?? one?.params?.uri;
    try {
      const r = await api.send('POST', 'mcp', line, { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(spoken || version ? { 'mcp-protocol-version': String(spoken || version) } : {}), ...(session ? { 'mcp-session-id': session } : {}), ...(spoken && one?.method ? { 'mcp-method': one.method, ...(name && /^(tools\/call|prompts\/get|resources\/read)$/.test(one.method) ? { 'mcp-name': plain(name) } : {}) } : {}) }), text = (await bytes(r)).toString('utf8');
      if (r.statusCode === 401) throw new Trouble(EXIT.signedOut, 'This computer is not signed in to Scry.', 'Run `scry login` in a terminal, then try again.'); if (!text.trim()) return;
      let back: any; try { back = JSON.parse(text); } catch { throw new Trouble(EXIT.unavailable, `Scry is not answering properly (${r.statusCode}).`); } if (one?.method === 'initialize' && back.result?.protocolVersion) { version = back.result.protocolVersion; session = String(r.headers['mcp-session-id'] ?? ''); }
      if (back.jsonrpc || Array.isArray(back)) say(back); else throw new Trouble(EXIT.broken, back.error?.message ?? 'Scry would not do that.', back.error?.fix ?? '');
    } catch (e) { const { message, fix } = e as Trouble; for (const x of wants) say({ jsonrpc: '2.0', id: x.id, error: { code: -32603, message: [/[.?!]$/.test(message) ? message : `${message}.`, fix].filter(Boolean).join(' ') } }); }
  };
  io.in.setEncoding('utf8');
  for await (const chunk of io.in) {
    left += chunk; const lines = left.split('\n'); left = lines.pop()!;
    // The first exchange settles which version is spoken, so nothing overtakes it.
    for (const line of lines) if (line.trim()) { const work = pass(line).finally(() => running.delete(work)); running.add(work); if (/"method"\s*:\s*"initialize"/.test(line)) await work; }
  }
  if (left.trim()) await pass(left); await Promise.all(running); return EXIT.fine;
}
