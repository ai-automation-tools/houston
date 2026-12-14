// Call the running Core's Control API from a terminal. The window calls it through src/main/core.js.
//   node core/ctl.js <method> [key=value ...]       or   node core/ctl.js <method> '<JSON params>'
//   npm run ctl -- identity.create id=local:dev-shell kind=ai-agent displayName="Dev shell"
// A value that parses as JSON (a number, true, ["a","b"]) is taken as JSON, anything else as text.
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { ADMIN_METHODS, WINDOW_CONFIRM_MS, callControl, dataDir } from './client.js';
import { importPlan } from './mcp-import.js';

const [method, ...args] = process.argv.slice(2);
if (!method) {
  console.error('usage: node core/ctl.js <method> [key=value ...] | [JSON params]   e.g. identity.list, session.list');
  process.exit(1);
}

/** @returns {Promise<string>} one line from stdin; typed without echo when it's a terminal */
async function readValue() {
  if (!process.stdin.isTTY) {
    let text = '';
    for await (const c of process.stdin) text += c;
    return text.replace(/\r?\n$/, '');
  }
  process.stderr.write('Value (not shown), then Enter: ');
  process.stdin.setRawMode(true);
  let text = '';
  let done = false;
  // A paste arrives as one chunk, Enter included.
  for await (const c of process.stdin) {
    for (const ch of c.toString('utf8')) {
      if (ch === '\u0003') { process.stdin.setRawMode(false); process.exit(130); }
      if (ch === '\r' || ch === '\n') { done = true; break; }
      text = ch === '\b' || ch === '\x7f' ? text.slice(0, -1) : text + ch;
    }
    if (done) break;
  }
  process.stdin.setRawMode(false);
  process.stdin.pause();
  process.stderr.write('\n');
  return text;
}

/**
 * A learning run's draft grants, one at a time: each one the operator answers y to is added
 * through grant.add, with every check that applies there. Anything else adds nothing.
 * @param {{ proposals?: { resource: string, permission: string, evidence: string[] }[] }} result @param {string} identity
 */
async function review(result, identity) {
  const proposals = result.proposals ?? [];
  if (!proposals.length) return;
  if (!process.stdin.isTTY) {
    console.error(`${proposals.length} draft grants; none added. Run it in a terminal to answer each, or add one with grant.add.`);
    return;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    for (const p of proposals) {
      const yes = /^y(es)?$/i.test((await rl.question(`\n${p.permission} ${p.resource}\n  refused: ${p.evidence.join(', ')}\nAdd this grant to ${identity}? [y/N] `)).trim());
      if (!yes) { console.error('  not added'); continue; }
      console.error("  waiting for Run on its card in Houston's window…");
      const g = /** @type {any} */ (await callControl(dataDir(), 'grant.add', { identity, resource: p.resource, permission: p.permission, effect: 'allow' }, { timeoutMs: WINDOW_CONFIRM_MS }));
      console.error(`  added: grant ${g.id}`);
    }
  } finally { rl.close(); }
}

/**
 * mcp.import (HOU-AIMCP-009): another client's servers, each shown as the registration it would
 * be and added only on a y. Env values and headers become secret: references; no value is printed.
 * @param {Record<string, unknown>} p from=<file>, only=a,b
 */
async function importServers(p) {
  if (typeof p.from !== 'string') throw new Error('from=<path to .mcp.json or .claude.json>');
  const plan = importPlan(JSON.parse(fs.readFileSync(p.from, 'utf8').replace(/^\uFEFF/, '')), typeof p.only === 'string' ? p.only.split(',') : []);
  const rl = process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stderr }) : null;
  if (!rl) console.error('Not a terminal: showing what would be added, adding nothing.');
  /** @type {string[]} */
  const after = [];
  try {
    for (const x of plan) {
      if (x.skip) { console.error(`\n${x.name}: skipped, ${x.skip}`); continue; }
      console.error(`\n${x.name}`);
      if (x.secrets.length) console.error(`  values to store in the vault, not shown: ${x.secrets.map((s) => `${s.from} -> secret:${s.name}`).join(', ')}`);
      // A bare command (npx, uvx): the folder it's in on this PATH is the one its container needs.
      if (x.spec?.transport === 'container' && !/** @type {string[]} */ (x.spec.pathDirs).length) {
        const prog = String(x.spec.command).replace(/^"([^"]+)".*|^(\S+).*/, '$1$2');
        const dir = (process.env.PATH ?? '').split(';').find((d) => d && ['', '.exe', '.cmd', '.bat'].some((ext) => fs.existsSync(`${d}\\${prog}${ext}`)));
        if (dir) x.spec.pathDirs = [dir];
        console.error(dir ? `  pathDirs: ${dir} (where ${prog} is on your PATH)` : `  ${prog} is not on your PATH: it won't start in its container; register it by hand with pathDirs`);
      }
      console.error(`  npm run ctl -- mcp.add '${JSON.stringify(x.spec)}'`);
      if (!rl || !/^y(es)?$/i.test((await rl.question(`Register ${x.name}? [y/N] `)).trim())) { console.error('  not added'); continue; }
      await callControl(dataDir(), 'mcp.add', x.spec);
      console.error('  registered: nothing runs until you Install it in Integrations');
      for (const s of x.secrets) {
        after.push(`Get-Clipboard | npm run ctl -- secret.set name=${s.name}    # the ${s.from} value${x.spec?.transport === 'http' ? ', without "Bearer "' : ''}`);
        after.push(`npm run ctl -- grant.add identity=local:mcp/${x.name} resource=secret:${s.name} permission=use`);
      }
    }
  } finally { rl?.close(); }
  if (after.length) console.error(`\nThen store each value and let its server use it:\n${after.join('\n')}`);
}

/** @type {Record<string, unknown>} */
let params = {};
try {
  if (args.length === 1 && args[0].trim().startsWith('{')) params = JSON.parse(args[0]);
  else for (const a of args) {
    const i = a.indexOf('=');
    if (i < 1) throw new Error(`'${a}' is not key=value`);
    const v = a.slice(i + 1);
    try { params[a.slice(0, i)] = JSON.parse(v); } catch { params[a.slice(0, i)] = v; }
  }
  // A secret's value never goes on the command line (history, process lists): it's read from
  // stdin, piped or typed with no echo.  Get-Content token.txt | npm run ctl -- secret.set name=github-token
  if (method === 'secret.set' && params.value === undefined) params.value = await readValue();
  // An export is piped in whole:  Get-Content lab.json -Raw | node core/ctl.js profile.restore
  if (method === 'profile.restore' && params.export === undefined) {
    if (process.stdin.isTTY) throw new Error('pipe the export in: Get-Content lab.json -Raw | node core/ctl.js profile.restore');
    params.export = JSON.parse((await readValue()).replace(/^﻿/, ''));
  }
  if (method === 'mcp.import') { await importServers(params); process.exit(0); }
  // A learning run answers when it ends: its budget, and a minute more. A window-only method waits for its card (HOU-SEC-004).
  const timeoutMs = method === 'identity.learn' ? ((Number(params.minutes) || 5) + 1) * 60_000 : ADMIN_METHODS.includes(method) ? WINDOW_CONFIRM_MS : undefined;
  if (ADMIN_METHODS.includes(method)) console.error(`${method} runs once you click Run on its card in Houston's window (it waits ${Math.round(WINDOW_CONFIRM_MS / 60_000 * 10) / 10} min at most)…`);
  const result = await callControl(dataDir(), method, params, timeoutMs ? { timeoutMs } : undefined);
  console.log(JSON.stringify(result, null, 2));
  if (method === 'identity.learn') await review(/** @type {any} */ (result), String(params.identity));
} catch (e) {
  const err = /** @type {Error & { code?: string }} */ (e);
  console.error(err.code === 'ENOENT' ? 'the Core is not running (no control.json in its data folder)' : `${err.code ?? 'error'}: ${err.message}`);
  process.exit(1);
}
