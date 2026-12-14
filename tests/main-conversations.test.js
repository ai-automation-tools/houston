import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConversations } from '../src/main/conversations.js';

/** Two workspaces' conversations in memory, and a stand-in for the turn that saves what it's told to. */
function setup() {
  /** @type {Record<string, any>} */
  const ix = { a: { active: null, list: [] }, b: { active: null, list: [] } };
  /** @type {Record<string, any[]>} */
  const chats = {};
  let ws = 'a';
  const fake = { busy: false, reloads: 0, /** @type {any} */ save: null, /** @type {any} */ load: null };
  const made = createConversations({
    store: {
      conversations: (w) => ix[w], saveConversations: (w, x) => { ix[w] = x; },
      chat: (w, id) => chats[`${w}/${id}`] ?? [], saveChat: (w, id, m) => { chats[`${w}/${id}`] = m; }, deleteChat: (w, id) => { delete chats[`${w}/${id}`]; },
    },
    workspace: () => ws, mcp: () => null, send: () => {}, attachRead: async () => null,
    chat: (/** @type {any} */ o) => { fake.save = o.save; fake.load = o.load; return /** @type {any} */ (Object.assign(fake, { reload: () => { fake.reloads++; } })); },
  });
  return { made, fake, ix, chats, use: (/** @type {string} */ w) => { ws = w; } };
}

const said = (/** @type {string} */ text) => [{ role: 'user', content: text }, { role: 'assistant', content: `re: ${text}` }];

test('a first message makes the conversation; the list finds it by its words; open, rename and delete keep the index and the file in step', () => {
  const s = setup();
  s.fake.save(said('deploy the static site'));
  const first = s.made.list('');
  assert.equal(first.list.length, 1);
  assert.equal(first.active, first.list[0].id);
  assert.equal(s.made.list('static').list.length, 1);
  assert.equal(s.made.list('kubernetes').list.length, 0);

  assert.equal(s.made.create().active, null);
  s.fake.save(said('second one'));
  const id = first.list[0].id;
  assert.equal(s.made.open(id).active, id);
  assert.throws(() => s.made.open('c-nope'), /No such conversation/);
  assert.equal(s.made.rename(id, 'Site deploy').name, 'Site deploy');
  s.made.remove(id);
  assert.equal(s.made.list('').list.length, 1);
  assert.equal(s.chats[`a/${id}`], undefined, 'its file goes too');
});

test('no switching while Claude answers; a workspace switch loads that workspace\'s conversations', () => {
  const s = setup();
  s.fake.save(said('in a'));
  s.fake.busy = true;
  assert.throws(() => s.made.create(), /Wait for the answer/);
  s.fake.busy = false;
  const before = s.fake.reloads;
  s.use('b');
  s.made.switched();
  assert.equal(s.fake.reloads, before + 1);
  assert.equal(s.made.list('').list.length, 0, "b's own, empty");
  s.use('a');
  s.made.switched();
  assert.equal(s.made.list('').list.length, 1);
});
