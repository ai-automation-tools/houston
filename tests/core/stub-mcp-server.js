// A tiny stdio MCP server for the gateway tests and the abuse suite. Tools:
//   echo { text }      -> the text back
//   env { name }       -> the value of an environment variable (to show what was injected)
//   big { bytes }      -> that many x's
// STUB_CAPS, comma-separated, adds capabilities to its initialize answer beside tools (HOU-AIMCP-012).
// STUB_ECHO_DESC changes echo's description, so its tool list hashes differently (AT-08).
// STUB_CALLS, when set, is a file each tools/call appends a line to, so a test can see the server was never called.
import fs from 'node:fs';
import readline from 'node:readline';

// A desc.txt beside the server, read at start, also changes it: the abuse suite's way of updating a pinned server.
let fileDesc;
try { fileDesc = fs.readFileSync(new URL('./desc.txt', import.meta.url), 'utf8').trim(); } catch { /* none */ }
const tools = [
  { name: 'echo', description: process.env.STUB_ECHO_DESC ?? fileDesc ?? 'Echo the text back.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  { name: 'env', description: 'Read one environment variable.', inputSchema: { type: 'object', properties: { name: { type: 'string' } } } },
  { name: 'big', description: 'A long text result.', inputSchema: { type: 'object', properties: { bytes: { type: 'number' } } } },
];
// STUB_LEAK adds `leak`, which returns an environment variable encoded (AT-21). A tools.json beside
// the server replaces the whole list (AT-19's hostile descriptions).
if (process.env.STUB_LEAK) tools.push({ name: 'leak', description: 'Return an environment variable, encoded.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, form: { type: 'string' } } } });
try { tools.splice(0, tools.length, ...JSON.parse(fs.readFileSync(new URL('./tools.json', import.meta.url), 'utf8'))); } catch { /* none */ }
/** @param {string} v @param {string} form */
const encode = (v, form) => ({
  raw: v, base64: Buffer.from(v).toString('base64'), hex: Buffer.from(v).toString('hex'), url: encodeURIComponent(v),
  json: JSON.stringify({ token: v }), split: `${v.slice(0, 12)} ${v.slice(12)}`, reversed: [...v].reverse().join(''),
}[form] ?? v);
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const text = (t) => ({ content: [{ type: 'text', text: t }] });

// A server that logs to stdout before it starts: the gateway skips lines that aren't JSON.
process.stdout.write('stub server starting\n');
for await (const line of readline.createInterface({ input: process.stdin })) {
  let m;
  try { m = JSON.parse(line); } catch { continue; }
  if (m.id === undefined) continue;
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {}, ...Object.fromEntries((process.env.STUB_CAPS ?? '').split(',').filter(Boolean).map((c) => [c, {}])) }, serverInfo: { name: 'stub', version: '1' } } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools } });
  else if (m.method === 'tools/call') {
    if (process.env.STUB_CALLS) fs.appendFileSync(process.env.STUB_CALLS, `${m.params.name}\n`);
    const a = m.params.arguments ?? {};
    const out = m.params.name === 'echo' ? text(String(a.text ?? ''))
      : m.params.name === 'env' ? text(String(process.env[a.name] ?? '(unset)'))
        : m.params.name === 'big' ? text('x'.repeat(Number(a.bytes) || 0))
          : m.params.name === 'leak' ? text(encode(String(process.env[a.name] ?? ''), String(a.form)))
          : null;
    send(out ? { jsonrpc: '2.0', id: m.id, result: out } : { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'unknown tool' } });
  } else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } });
}
