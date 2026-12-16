# Contributing to Houston

Thanks for helping. The full guide is on the docs site: [Contributing](https://houston.ai-automation-tools.dev/docs/contributing.html). The short version:

- **Sign off every commit** under the [Developer Certificate of Origin](https://developercertificate.org/): `git commit -s`. CI's `dco` job fails a pull request from a fork with a commit that isn't signed off.
- **Licence.** Houston is GPL-3.0-or-later, and what you contribute is under the same licence. A new runtime dependency needs a GPL-3.0-compatible licence (MIT, BSD, Apache-2.0, LGPL, GPL); say which in the pull request.
- **Checks.** `npm run lint` and `npm test` must pass. Run `npm run smoke` when you change `src/main/`, `src/preload/` or `src/renderer/` and have a Windows desktop session.
- **Docs move with code.** A change a user can see updates its page in [houston-site](https://github.com/ai-automation-tools/houston-site); the pull request says `Docs site:` with that PR's link, or `no change` and why.
- **Security reports** don't go in issues: see [SECURITY.md](SECURITY.md).
- **Agents** working in this repo read [AGENTS.md](AGENTS.md); the security invariants a change must keep are in [docs/security-invariants.md](docs/security-invariants.md).

Commit subjects are plain imperative sentences, with no Conventional Commit prefix.
