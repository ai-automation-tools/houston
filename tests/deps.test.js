import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

/** @param {string} dir @returns {string[]} */
const jsFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? jsFiles(p) : /\.(c|m)?js$/.test(e.name) ? [p] : [];
});

test('every package the app or the Core imports at runtime is in dependencies (electron-builder ships only those)', () => {
  /** @type {Set<string>} */
  const missing = new Set();
  for (const file of [...jsFiles(path.join(root, 'core')), ...jsFiles(path.join(root, 'src'))]) {
    const text = fs.readFileSync(file, 'utf8');
    for (const [, spec] of text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)) {
      if (/^(\.|\/|node:)/.test(spec) || builtinModules.includes(spec)) continue;
      const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
      // Electron is the runtime itself, which electron-builder expects as a devDependency.
      if (name !== 'electron' && !Object.hasOwn(pkg.dependencies, name)) missing.add(`${name} (${path.relative(root, file)})`);
    }
  }
  assert.deepEqual([...missing], []);
});
