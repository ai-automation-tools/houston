// THIRD_PARTY_NOTICES.txt: every production package in package-lock.json with its licence text,
// for each GitHub Release and, later, the installer (audit 2026-12-09, HOU-RELEASE-008).
// A package that ships no licence file is listed with its declared licence and its homepage.
// Usage: node scripts/third-party-notices.mjs [out]   (default: print to stdout)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOTICE = /^(licen[cs]e|copying|notice)/i;

/** @param {string} root */
export function notices(root = ROOT) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const app = lock.packages[''];
  const rows = Object.entries(lock.packages)
    .filter(([key, p]) => key && !p.dev && !p.optional)
    .map(([key, p]) => {
      const dir = path.join(root, key);
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      const files = fs.readdirSync(dir).filter((n) => NOTICE.test(n)).sort();
      return { name: pkg.name, version: pkg.version, license: p.license ?? pkg.license ?? 'unknown', homepage: pkg.homepage ?? pkg.repository?.url ?? pkg.repository ?? '', texts: files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim()) };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const bar = '-'.repeat(78);
  return [
    `Third-party notices for ${app.name} ${app.version}`,
    `Houston is GPL-3.0-only. It includes the ${rows.length} packages below, each under its own licence.`,
    '',
    ...rows.flatMap((r) => [bar, `${r.name} ${r.version} (${r.license})${r.homepage ? `\n${r.homepage}` : ''}`, '',
      ...(r.texts.length ? r.texts.flatMap((t) => [t, '']) : [`The package ships no licence file; it declares ${r.license}.`, ''])]),
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = notices();
  if (process.argv[2]) fs.writeFileSync(process.argv[2], text); else process.stdout.write(text);
}
