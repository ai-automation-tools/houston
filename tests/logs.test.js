import test from 'node:test';
import assert from 'node:assert/strict';
import { LOG_LIMIT, POLICY_ACTIONS, explainRequest, logDay, logFilter, logRow, sessionChoices, sessionIdFromUrl, sessionUrl, timelineBody } from '../src/shared/logs.js';
import { isAllowedNavigation } from '../src/shared/url.js';
import { ACTIONS } from '../core/policy.js';

test('logDay heads events Today, Yesterday or with their date, in local time', () => {
  const now = new Date(2026, 10, 27, 0, 30);
  assert.equal(logDay(new Date(2026, 10, 27, 0, 5).toISOString(), now), 'Today');
  assert.equal(logDay(new Date(2026, 10, 26, 23, 59).toISOString(), now), 'Yesterday');
  assert.equal(logDay(new Date(2026, 10, 20, 12).toISOString(), now), new Date(2026, 10, 20, 12).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }));
  assert.equal(logDay('not a time', now), 'Unknown date');
});

test('logFilter passes only an identity, a session and a decision, and maps session to session_id', () => {
  assert.deepEqual(logFilter({ identity: 'local:a', session: 's1', result: 'deny' }), { identity: 'local:a', session_id: 's1', result: 'deny', limit: LOG_LIMIT });
  assert.deepEqual(logFilter({ identity: '', session: '', result: '' }), { limit: LOG_LIMIT });
  assert.deepEqual(logFilter(undefined), { limit: LOG_LIMIT });
  assert.deepEqual(logFilter({ type: 'session.start', since: 'x', limit: 5 }), { limit: LOG_LIMIT });
  assert.throws(() => logFilter({ result: 'maybe' }), /allow, ask or deny/);
  assert.throws(() => logFilter({ identity: 7 }), /identity is an id/);
  assert.throws(() => logFilter({ session: 'x'.repeat(101) }), /session is an id/);
});

test('logRow names what happened to what, with who, and the reasons in its title', () => {
  const r = logRow({
    type: 'egress.connect', time: '2026-11-12T10:00:00Z', identity: { subject: 'local:a' }, session_id: 's1',
    resource: { type: 'NetHost', id: 'example.org:443' }, decision: { result: 'deny', reasons: ['no grant'] },
  });
  assert.equal(r.result, 'deny');
  assert.equal(r.icon, '✕');
  assert.equal(r.name, 'egress.connect example.org:443');
  assert.match(r.sub, /^local:a · /);
  assert.match(r.title, /egress\.connect: deny \(no grant\)/);
  assert.match(r.title, /session s1/);
  // A resource that is the session itself isn't repeated; an approval says its answer.
  assert.equal(logRow({ type: 'session.end', session_id: 's1', resource: { id: 's1' }, decision: { result: 'allow' } }).name, 'session.end');
  assert.equal(logRow({ type: 'approval.decided', resource: { id: 'h:443' }, decision: { result: 'allow' }, approval: { answer: 'once' } }).name, 'approval.decided h:443 (once)');
  assert.equal(logRow({ type: 'approval.requested', decision: { result: 'ask' } }).icon, '?');
  assert.equal(logRow({ type: 'x', time: 'nonsense' }).sub, '? · ?');
});

test('sessionChoices lists started sessions newest first', () => {
  const c = sessionChoices([
    { session_id: 's1', identity: { subject: 'local:a' }, time: '2026-11-12T10:00:00Z' },
    { session_id: null, time: '2026-11-12T10:01:00Z' },
    { session_id: 's2', identity: { subject: 'local:b' }, time: '2026-11-12T10:02:00Z' },
  ]);
  assert.deepEqual(c.map((x) => x.id), ['s2', 's1']);
  assert.match(c[0].label, /^local:b · /);
});

test('a transcript page: its address, only from the app, and the text escaped', async () => {
  const { transcriptUrl, transcriptIdFromUrl, transcriptBody } = await import('../src/shared/logs.js');
  const { isAllowedNavigation, toUrl } = await import('../src/shared/url.js');
  const { escapeHtml } = await import('../src/shared/docs.js');
  const id = '73184f7e-e4ef-439e-8cb6-6118c69ef29e';
  assert.equal(transcriptIdFromUrl(transcriptUrl(id)), id);
  for (const bad of ['acc://transcript/', 'acc://transcript/../audit', 'acc://transcript/a/b', 'acc://runlog/1']) assert.equal(transcriptIdFromUrl(bad), null, bad);
  assert.equal(isAllowedNavigation(transcriptUrl(id)), true);
  assert.equal(isAllowedNavigation(transcriptUrl(id), 'https://evil.example/'), false);
  assert.equal(toUrl(transcriptUrl(id)), transcriptUrl(id));
  const body = transcriptBody({ id, text: '<script>x</script>\n', bytes: 2048, truncated: true }, escapeHtml);
  assert.ok(!body.includes('<script>'));
  assert.match(body, /2 KB · the newest 1 MB/);
  assert.match(transcriptBody({ id, text: '\n', bytes: 0, truncated: false }, escapeHtml), /Nothing printed yet/);
});

test('logRow marks an unconfined identity other than the operator', () => {
  const e = (subject, containment) => ({ type: 'session.start', time: '2026-11-13T12:00:00Z', session_id: 's', identity: { subject, containment }, resource: { type: 'Session', id: 's' }, decision: { result: 'allow' } });
  assert.match(logRow(e('local:wide', 'unconfined')).sub, /^⚠ local:wide/);
  assert.match(logRow(e('local:wide', 'unconfined')).title, /unconfined: outside any container/);
  assert.match(logRow(e('local:operator', 'unconfined')).sub, /^local:operator/);
  assert.match(logRow(e('local:dev', 'container')).sub, /^local:dev/);
});

test('explainRequest: a denied or asked agent request becomes a policy.explain call; the operator\'s and the Core\'s never do (HOU-AIMCP-006)', () => {
  assert.deepEqual(POLICY_ACTIONS, Object.keys(ACTIONS), 'the window\'s list is the policy\'s');
  const e = { type: 'egress.connect', action: 'net.connect', identity: { subject: 'local:dev' }, resource: { type: 'Host', id: 'example.org:443' }, decision: { result: 'deny', reasons: ['no grant matches'] } };
  assert.deepEqual(explainRequest(e), { identity: 'local:dev', action: 'net.connect', resource: 'example.org:443', attended: true });
  assert.equal(explainRequest({ ...e, decision: { result: 'deny', reasons: ['ask is deny in an unattended run'] } })?.attended, false);
  assert.equal(explainRequest({ ...e, decision: { result: 'allow' } }), null);
  assert.equal(explainRequest({ ...e, identity: { subject: 'local:operator' } }), null);
  assert.equal(explainRequest({ ...e, action: 'mcp.request' }), null);
});

test('a session timeline lists its events in order, from its start, with what came back and its links (HOU-AIMCP-005)', () => {
  const esc = (/** @type {string} */ t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const id = 'aaaaaaaa-1111-2222-3333-444444444444';
  const who = { subject: 'local:dev', containment: 'container' };
  const events = [
    { time: '2026-12-14T10:00:00.000Z', type: 'session.start', action: 'session.start', identity: who, session_id: id, resource: { type: 'Session', id }, decision: { result: 'allow', policy_version: 'pv-7', reasons: ['started'] }, parent_session_id: 'pppppppp-0000' },
    { time: '2026-12-14T10:00:05.000Z', type: 'mcp.tool_call', action: 'tool.call', identity: who, session_id: id, resource: { type: 'Tool', id: 'fs/read<x>' }, decision: { result: 'allow', reasons: ['granted'] }, outcome: { status: 'ok', duration_ms: 12, result_bytes: 2048, result_hash: 'sha256:abcdef0123456789' }, approval: { id: 'card1234xyz', answer: 'once' } },
    { time: '2026-12-14T10:01:02.000Z', type: 'net.connect', action: 'net.connect', identity: who, session_id: id, resource: { type: 'Host', id: 'evil.example:443' }, decision: { result: 'deny', reasons: ['no grant'] } },
    { time: '2026-12-14T11:02:03.000Z', type: 'session.end', action: 'session.end', identity: who, session_id: id, resource: { type: 'Session', id }, decision: { result: 'allow' }, outcome: { status: 'error', error_code: '1' } },
  ];
  const html = timelineBody({ id, events, truncated: false, children: [{ id: 'cccccccc-9', identity: 'local:helper', time: '2026-12-14T10:00:30.000Z' }], transcript: true }, esc);
  const order = ['session.start', 'mcp.tool_call', 'net.connect', 'session.end'].map((t) => html.indexOf(t));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'oldest first');
  for (const want of ['+0:00', '+0:05', '+1:02', '+1:02:03', '2,048 bytes back', 'hash abcdef012345', 'card card1234 (once)', 'pv-7', 'no grant', '(error, 1)', 'fs/read&lt;x&gt;']) assert.ok(html.includes(want), want);
  assert.ok(!html.includes('<x>'), 'escaped');
  assert.ok(html.includes(`href="acc://transcript/${id}"`));
  assert.ok(html.includes('href="acc://session/pppppppp-0000"'), 'its parent');
  assert.ok(html.includes('href="acc://session/cccccccc-9"') && html.includes('local:helper, +0:30'), 'its sub-agent');
  assert.match(timelineBody({ id, events: [], truncated: true, children: [], transcript: false }, esc), /no transcript[\s\S]*newest 1,000[\s\S]*No events/);
  assert.equal(sessionUrl(id), `acc://session/${id}`);
  assert.equal(sessionIdFromUrl(sessionUrl(id)), id);
  assert.equal(sessionIdFromUrl('acc://session/../x'), null);
  // The page opens from the app, and its links from a timeline only.
  assert.equal(isAllowedNavigation(sessionUrl(id)), true);
  assert.equal(isAllowedNavigation(`acc://transcript/${id}`, sessionUrl('other')), true);
  assert.equal(isAllowedNavigation(sessionUrl('x'), sessionUrl('y')), true);
  assert.equal(isAllowedNavigation(sessionUrl(id), 'https://evil.example/'), false);
  assert.equal(isAllowedNavigation('acc://settings/', sessionUrl(id)), false);
});
