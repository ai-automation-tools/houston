import test from 'node:test';
import assert from 'node:assert/strict';
import { ANSWERS, CONTROL_SESSION, argsTag, askNote, describeAsk, isAnswer, secondsLeft, sessionLabel } from '../src/shared/approvals.js';
import { ANSWERS as CORE_ANSWERS, CONTROL_SESSION as CORE_CONTROL } from '../core/approvals.js';

test('describeAsk says exactly what was asked', () => {
  assert.equal(describeAsk({ action: 'net.connect', resource: { type: 'Host', id: 'example.com:443' } }), 'connect to example.com:443');
  assert.equal(describeAsk({ action: 'tool.call', resource: { type: 'Tool', id: 'github/create_issue' } }), 'call the tool github/create_issue');
  assert.equal(describeAsk({ action: 'tool.call', resource: { type: 'Tool', id: 'github/create_issue', args_preview: '{"title":"x"}' } }), 'call the tool github/create_issue with {"title":"x"}');
  assert.equal(describeAsk({ action: 'command.run', resource: { type: 'Command', id: 'git push' } }), 'run git push');
  assert.equal(describeAsk({ action: 'secret.use', resource: { type: 'Secret', id: 'gh' } }), 'secret.use on Secret gh');
});

test('secondsLeft counts down to zero and stays there', () => {
  const at = Date.parse('2026-11-12T00:00:00Z');
  assert.equal(secondsLeft('2026-11-12T00:02:00Z', at), 120);
  assert.equal(secondsLeft('2026-11-12T00:00:00.400Z', at), 1);
  assert.equal(secondsLeft('2026-11-11T23:59:00Z', at), 0);
});

test('the window offers the answers the Core takes, and nothing else', () => {
  assert.deepEqual(ANSWERS, CORE_ANSWERS);
  assert.ok(isAnswer('session'));
  for (const v of ['yes', 'constructor', 1, null]) assert.equal(isAnswer(v), false);
});

test('a sub-agent card says it starts one, with the task and grants asked for', () => {
  assert.equal(describeAsk({ action: 'session.spawn', resource: { type: 'Session', id: 'delegate', args_preview: '{"task":"dir"}' } }), 'start a sub-agent with {"task":"dir"}');
});

test('the card shows hidden characters as code points, so it reads like what runs (HOU-SEC-003)', () => {
  const card = { action: 'tool.call', resource: { type: 'Tool', id: 'gh/x', args_preview: '{"a":"ok\u202Egnp.exe\u200B"}' } };
  assert.equal(describeAsk(card), 'call the tool gh/x with {"a":"ok⟦U+202E⟧gnp.exe⟦U+200B⟧"}');
});

test('the card names the arguments hash and the session answer says what it covers (HOU-UX-003)', () => {
  const call = { resource: { type: 'Tool', id: 'gh/x', args_hash: 'abcdef0123456789' } };
  const host = { resource: { type: 'Host', id: 'example.com:443' } };
  assert.equal(argsTag(call.resource), 'arguments #abcdef01');
  assert.equal(argsTag(host.resource), '');
  assert.equal(sessionLabel(call), 'Allow identical calls this session');
  assert.equal(sessionLabel(host), 'Allow for this session');
  assert.match(askNote(call), /^No answer = denied\. .*same arguments/);
  assert.match(askNote({ ...host, containment: 'unconfined' }), /^⚠ Broad access: .*only check/);
});

test("a Control API call's card says it's a program running as you, and allows once (HOU-SEC-004)", () => {
  assert.equal(CONTROL_SESSION, CORE_CONTROL);
  const card = { action: 'control.call', session_id: CONTROL_SESSION, containment: 'unconfined', resource: { type: 'ControlMethod', id: 'grant.add', args_preview: '{"identity":"local:dev"}' } };
  assert.equal(describeAsk(card), 'call the Core\'s grant.add with {"identity":"local:dev"}');
  assert.match(askNote(card), /^No answer = not run\. A program running as you/);
  assert.doesNotMatch(askNote(card), /this session/);
});

test('the card shows line and paragraph separators as code points too', () => {
  assert.equal(describeAsk({ action: 'command.run', resource: { type: 'Command', id: 'a\u2028b\u2029c' } }), 'run a⟦U+2028⟧b⟦U+2029⟧c');
});
