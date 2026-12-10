#!/usr/bin/env bash
# Fails when a commit in BASE..HEAD (merges aside) lacks "Signed-off-by:" with its author's
# name and email. CI's dco job runs it on an outside contributor's pull request (D-05).
set -euo pipefail
missing=0
for c in $(git rev-list --no-merges "$1..$2"); do
  author=$(git log -1 --format='%an <%ae>' "$c")
  if ! git log -1 --format=%B "$c" | grep -qiF "Signed-off-by: $author"; then
    echo "::error::$(git log -1 --format='%h' "$c") has no 'Signed-off-by: $author'. Sign it off with git commit -s (Contributing, on the docs site)."
    missing=1
  fi
done
exit "$missing"
