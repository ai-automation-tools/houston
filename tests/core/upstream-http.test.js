import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { connectHttp, initialize, listTools } from '../../core/upstream.js';

/**
 * A Streamable HTTP server that answers every POST the way `reply` says: JSON, or an event
 * stream written in the chunks it returns. It records what the client posted.
 * @param {(msg: any) => { json?: object, events?: string[] }} reply
 */
async function serve(reply) {
  /** @type {any[]} */
  const got = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const msg = JSON.parse(body);
      got.push({ msg, session: req.headers['mcp-session-id'] });
      // Notifications and the client's replies to the server's requests get a bare 202.
      if (msg.method === undefined || msg.id === undefined) { res.writeHead(202).end(); return; }
      const r = reply(msg);
      if (r.json) { res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' }).end(JSON.stringify(r.json)); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' });
      for (const chunk of r.events ?? []) { res.write(chunk); await new Promise((ok) => setTimeout(ok, 5)); }
      res.end();
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(undefined)));
  const url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/mcp`;
  return { url, got, close: () => new Promise((ok) => server.close(ok)) };
}

/** @param {object} m */
const ev = (m) => `event: message\ndata: ${JSON.stringify(m)}\n\n`;

test('an http server that answers with an event stream installs: initialize and tools/list are read from it (HOU-AIMCP-012)', async () => {
  const s = await serve((m) => {
    if (m.method === 'initialize') return { events: [': keep-alive\n\n', ev({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'sdk' } } })] };
    // A notification, a ping, a sampling request and someone else's answer arrive first; then
    // the answer, split across chunks between \r and \n, with CRLF endings and two data lines.
    const answer = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } });
    const half = answer.indexOf(',"result"'); // between tokens: the joining \n is whitespace
    return { events: [
      ev({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'hi' } }),
      ev({ jsonrpc: '2.0', id: 'p1', method: 'ping' }),
      ev({ jsonrpc: '2.0', id: 'x1', method: 'sampling/createMessage', params: {} }),
      ev({ jsonrpc: '2.0', id: 999, result: { not: 'ours' } }),
      `id: 7\r\ndata: ${answer.slice(0, half)}\r`, `\ndata: ${answer.slice(half)}\r\n\r\n`,
    ] };
  });
  const client = connectHttp({ url: s.url, timeoutMs: 5000 });
  const hello = await initialize(client, 'test');
  assert.equal(hello.protocolVersion, '2025-06-18');
  assert.deepEqual((await listTools(client)).map((t) => t.name), ['echo']);
  await new Promise((ok) => setTimeout(ok, 100));
  // The ping was answered and the sampling request refused, each with a POST on the session.
  const replies = s.got.filter((g) => g.msg.method === undefined);
  assert.deepEqual(replies.find((r) => r.msg.id === 'p1')?.msg, { jsonrpc: '2.0', id: 'p1', result: {} });
  assert.equal(replies.find((r) => r.msg.id === 'x1')?.msg.error?.code, -32601);
  assert.ok(replies.every((r) => r.session === 's1'));
  assert.ok(s.got.filter((g) => g.msg.method === 'tools/list').every((g) => g.session === 's1'));
  client.close();
  await s.close();
});

test('an event stream that ends without the answer, or carries bad JSON, is refused with a reason', async () => {
  const s = await serve((m) => (m.method === 'a' ? { events: [ev({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })] } : { events: ['data: {not json\n\n'] }));
  const client = connectHttp({ url: s.url, timeoutMs: 5000 });
  await assert.rejects(client.request('a'), /closed its event stream without answering/);
  await assert.rejects(client.request('b'), /JSON that does not parse/);
  client.close();
  await s.close();
});

test('an event stream that stays open without answering times out; JSON answers still work', async () => {
  const hold = http.createServer((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': open\n\n'); });
  await new Promise((ok) => hold.listen(0, '127.0.0.1', () => ok(undefined)));
  const slow = connectHttp({ url: `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (hold.address()).port}/mcp`, timeoutMs: 300 });
  await assert.rejects(slow.request('slow'), /no answer in 0 s/);
  slow.close();
  hold.closeAllConnections();
  await new Promise((ok) => hold.close(ok));

  const s = await serve((m) => ({ json: { jsonrpc: '2.0', id: m.id, result: { ok: true } } }));
  const client = connectHttp({ url: s.url, timeoutMs: 5000 });
  assert.deepEqual(await client.request('fast'), { ok: true });
  client.close();
  await s.close();
});

test('the SDK\'s resumption marker (an event with empty data) and a bare `data` line are skipped, not parsed', async () => {
  const s = await serve((m) => ({ events: ['id: r1\ndata:\n\n', 'data\n\n', 'retry: 1000\n\n', ev({ jsonrpc: '2.0', id: m.id, result: { ok: 1 } })] }));
  const client = connectHttp({ url: s.url, timeoutMs: 5000 });
  assert.deepEqual(await client.request('x'), { ok: 1 });
  client.close();
  await s.close();
});

test('a server that answers each reply with more requests gets at most 8 replies in flight, and replies never read a stream', async () => {
  let replies = 0;
  let inFlight = 0;
  let most = 0;
  const pings = (n) => Array.from({ length: n }, (_, i) => ev({ jsonrpc: '2.0', id: `p${i}`, method: 'ping' })).join('');
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const msg = JSON.parse(body);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (msg.method === undefined) {
        // A reply: answer it with a stream of more pings, held open, as a hostile server might.
        replies++;
        inFlight++;
        most = Math.max(most, inFlight);
        res.on('close', () => { inFlight--; });
        res.write(pings(50));
        return;
      }
      res.write(pings(50));
      setTimeout(() => res.end(ev({ jsonrpc: '2.0', id: msg.id, result: { ok: true } })), 200);
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(undefined)));
  const client = connectHttp({ url: `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/mcp`, timeoutMs: 5000 });
  assert.deepEqual(await client.request('x'), { ok: true });
  await new Promise((ok) => setTimeout(ok, 200));
  assert.ok(replies <= 8, `${replies} replies were sent`);
  assert.ok(most <= 8);
  client.close();
  server.closeAllConnections();
  await new Promise((ok) => server.close(ok));
});

test('a notification is not answered from a stream, and a JSON answer over 32 MB is refused as it arrives', async () => {
  const big = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const msg = JSON.parse(body);
      if (msg.id === undefined) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(ev({ jsonrpc: '2.0', result: {} })); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      const mb = 'x'.repeat(1024 * 1024);
      let sent = 0;
      const more = () => { while (sent < 40 && res.write(mb)) sent++; if (sent < 40) res.once('drain', more); else res.end(); };
      res.on('error', () => {});
      more();
    });
  });
  await new Promise((ok) => big.listen(0, '127.0.0.1', () => ok(undefined)));
  const client = connectHttp({ url: `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (big.address()).port}/mcp`, timeoutMs: 10000 });
  client.notify('notifications/initialized');
  await assert.rejects(client.request('huge'), /over 32 MB/);
  client.close();
  big.closeAllConnections();
  await new Promise((ok) => big.close(ok));
});
