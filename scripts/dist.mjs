// `npm run dist`: the Windows installer, dist/Houston-Setup-<version>.exe (ADR-006, HOU-RELEASE-004).
// electron-builder is pinned here and fetched by npx rather than kept in the lockfile: it's a build
// tool, not something Houston ships, and its own dependency tree would fail `npm audit` for code
// that never reaches a user. The packaged package.json gets the commit it was built from, which
// Health shows (git isn't there in an installed app). Unsigned until there's a certificate.
import { execFileSync, spawnSync } from 'node:child_process';

const BUILDER = 'electron-builder@26.18.0';
const git = (/** @type {string[]} */ args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const commit = git(['rev-parse', '--short', 'HEAD']);
const dirty = git(['status', '--porcelain', '--', 'src', 'core', 'scripts', 'build', 'package.json', 'package-lock.json']);
if (dirty && !process.argv.includes('--allow-dirty')) {
  console.error(`Uncommitted changes to the app's code; commit them, or pass --allow-dirty for a local test build:\n${dirty}`);
  process.exit(1);
}
const r = spawnSync('npx', ['--yes', BUILDER, '--win', 'nsis', '--publish', 'never', `-c.extraMetadata.buildCommit=${commit}${dirty ? '-dirty' : ''}`], { stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
