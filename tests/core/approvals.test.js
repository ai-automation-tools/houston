import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openAudit } from '../../core/audit.js';
import { ApprovalError, createApprovals } from '../../core/approvals.js';

function setup(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-approvals-'));
  const audit = openAudit(path.join(dir, 'audit'));
  t.after(() => { audit.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let changes = 0;
  const approvals = createApprovals({ audit, onChange: () => changes++, ...opts });
  const events = () => [...audit.events()];
  return { approvals, events, changes: () => changes };
}

const ask = (over = {}) => ({
  identity: 'local:dev', session_id: 's1', workspace: 'D:\\w', action: 'net.connect',
  resource: { type: 'Host', id: 'example.com:443' }, policy_version: 'v1', policy_ids: ['g1'], ...over,
});

test('once allows one request; the next identical one asks again', async (t) => {
  const s = setup(t);
  const first = s.approvals.ask(ask());
  const [card] = s.approvals.list();
  assert.deepEqual([card.identity, card.workspace, card.action, card.resource.id], ['local:dev', 'D:\\w', 'net.connect', 'example.com:443']);
  assert.ok(Date.parse(card.expiresAt) > Date.parse(card.createdAt));
  assert.deepEqual(s.approvals.decide(card.id, 'once'), { result: 'allow' });
  const firstOut = await first;
  assert.match(firstOut.approval_id ?? '', /^[0-9a-f-]{36}$/, 'a card answer names its card (HOU-AIMCP-005)');
  assert.deepEqual({ ...firstOut, approval_id: undefined }, { result: 'allow', reason: 'allowed once by the operator', approval_id: undefined });
  assert.deepEqual(s.approvals.list(), []);
  void s.approvals.ask(ask());
  assert.equal(s.approvals.list().length, 1);
  s.approvals.endSession('s1');
});

test('session allows identical requests for the rest of that session only', async (t) => {
  const s = setup(t);
  const first = s.approvals.ask(ask());
  s.approvals.decide(s.approvals.list()[0].id, 'session');
  assert.equal((await first).result, 'allow');
  assert.deepEqual(await s.approvals.ask(ask()), { result: 'allow', reason: 'allowed for this session by the operator' });
  // Another host, or another session, asks again.
  void s.approvals.ask(ask({ resource: { type: 'Host', id: 'other.com:443' } }));
  void s.approvals.ask(ask({ session_id: 's2' }));
  assert.equal(s.approvals.list().length, 2);
  // A session that ends denies what it had waiting and forgets its allows.
  const waiting = s.approvals.ask(ask({ resource: { type: 'Host', id: 'third.com:443' } }));
  s.approvals.endSession('s1');
  assert.deepEqual({ ...(await waiting), approval_id: undefined }, { ...{ result: 'deny', reason: 'the session ended' }, approval_id: undefined });
  assert.deepEqual(s.approvals.list().map((a) => a.session_id), ['s2']);
  void s.approvals.ask(ask());
  assert.equal(s.approvals.list().length, 2, 'the session allow is gone with its session');
  s.approvals.endSession('s1');
  s.approvals.endSession('s2');
});

test('a session allow on a tool call covers only the same arguments (HOU-SEC-003)', async (t) => {
  const s = setup(t);
  const call = (hash) => ask({ action: 'tool.call', resource: { type: 'Tool', id: 'gh/create_issue', args_preview: '{}', args_hash: hash } });
  const first = s.approvals.ask(call('aaa'));
  s.approvals.decide(s.approvals.list()[0].id, 'session');
  assert.equal((await first).result, 'allow');
  assert.equal((await s.approvals.ask(call('aaa'))).result, 'allow', 'identical arguments');
  void s.approvals.ask(call('bbb'));
  assert.equal(s.approvals.list().length, 1, 'other arguments ask again');
  s.approvals.endSession('s1');
});

test('deny, a timeout, and refused answers', async (t) => {
  const s = setup(t, { timeoutMs: 50 });
  const denied = s.approvals.ask(ask());
  const id = s.approvals.list()[0].id;
  assert.throws(() => s.approvals.decide(id, 'yes'), (e) => e instanceof ApprovalError && e.code === 'bad_request');
  assert.throws(() => s.approvals.decide(id, 'constructor'), (e) => e.code === 'bad_request');
  s.approvals.decide(id, 'deny');
  assert.deepEqual({ ...(await denied), approval_id: undefined }, { ...{ result: 'deny', reason: 'denied by the operator' }, approval_id: undefined });
  assert.throws(() => s.approvals.decide(id, 'once'), (e) => e.code === 'not_found');
  assert.deepEqual({ ...(await s.approvals.ask(ask())), approval_id: undefined }, { ...{ result: 'deny', reason: 'no answer in 0 s' }, approval_id: undefined });
  assert.deepEqual(s.approvals.list(), []);
  assert.ok(s.changes() >= 4);
});

test('every ask and outcome is audited, with who answered', async (t) => {
  const s = setup(t, { timeoutMs: 30 });
  const a = s.approvals.ask(ask());
  s.approvals.decide(s.approvals.list()[0].id, 'once');
  await a;
  await s.approvals.ask(ask({ resource: { type: 'Host', id: 'late.com:443' } }));
  const ev = s.events().map((e) => [e.type, e.decision.result, e.decision.reasons[0], e.approval.answer ?? null, e.approval.by ?? null, e.identity.subject, e.session_id, e.resource.id]);
  assert.deepEqual(ev, [
    ['approval.requested', 'ask', 'waiting for the operator', null, null, 'local:dev', 's1', 'example.com:443'],
    ['approval.decided', 'allow', 'allowed once by the operator', 'once', 'local:operator', 'local:dev', 's1', 'example.com:443'],
    ['approval.requested', 'ask', 'waiting for the operator', null, null, 'local:dev', 's1', 'late.com:443'],
    ['approval.decided', 'deny', 'no answer in 0 s', 'timeout', 'local:core', 'local:dev', 's1', 'late.com:443'],
  ]);
  assert.equal(s.events()[0].approval.id, s.events()[1].approval.id);
  assert.deepEqual(s.events()[1].decision.policy_ids, ['g1']);
});

test('past the cap an ask is denied at once, and those denials are one event with a count (HOU-SEC-015)', async (t) => {
  const s = setup(t, { limits: { session: 2, total: 3 } });
  void s.approvals.ask(ask());
  void s.approvals.ask(ask());
  assert.deepEqual(await s.approvals.ask(ask()), { result: 'deny', reason: 'this session already has 2 approvals waiting' });
  assert.deepEqual(await s.approvals.ask(ask()), { result: 'deny', reason: 'this session already has 2 approvals waiting' });
  void s.approvals.ask(ask({ session_id: 's2' }));
  assert.deepEqual(await s.approvals.ask(ask({ session_id: 's3' })), { result: 'deny', reason: '3 approvals are already waiting' });
  assert.equal(s.approvals.list().length, 3, 'no card for a denied ask');
  const over = () => s.events().filter((e) => e.type === 'approval.decided' && e.approval.answer === 'over cap');
  assert.equal(over().length, 2, 'one per session and reason, however many');
  s.approvals.endSession('s1');
  const folded = over().filter((e) => e.repeated);
  assert.deepEqual(folded.map((e) => [e.session_id, e.repeated]), [['s1', 1]]);
  // Room again once the session's cards are gone.
  void s.approvals.ask(ask({ session_id: 's3' }));
  assert.equal(s.approvals.list().length, 2);
  s.approvals.endSession('s2'); s.approvals.endSession('s3');
});

test('an answer from a paired remote device names it on approval.decided; one from the PC names none (ADR-007)', async (t) => {
  const s = setup(t);
  const first = s.approvals.ask(ask());
  s.approvals.decide(s.approvals.list()[0].id, 'once', 'Phone');
  await first;
  const second = s.approvals.ask(ask({ session_id: 's2' }));
  s.approvals.decide(s.approvals.list()[0].id, 'deny');
  await second;
  const decided = s.events().filter((e) => e.type === 'approval.decided').map((e) => e.approval);
  assert.equal(decided[0].via, 'Phone');
  assert.equal(decided[0].by, 'local:operator');
  assert.equal('via' in decided[1], false);
});
