#!/usr/bin/env bash
# Run on your own computer: make sure main is pushed, then run deploy/update.sh on the server over SSH.
# Only code goes to the server; nothing from the local database / media is sent.
#
#   DEPLOY_HOST=deploy@your-server scripts/push-update.sh          # asks on the server before applying
#   DEPLOY_HOST=deploy@your-server scripts/push-update.sh -y       # extra args are passed to deploy/update.sh
#
# DEPLOY_HOST / DEPLOY_DIR can also be put in .deploy.local (git-ignored):
#   DEPLOY_HOST=deploy@1.2.3.4
#   DEPLOY_DIR=/opt/bb-data-portal
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .deploy.local ] && source .deploy.local
DEPLOY_HOST="${DEPLOY_HOST:?set DEPLOY_HOST=user@server (or put it in .deploy.local)}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/bb-data-portal}"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[ "$BRANCH" = main ] || { echo "✗ you are on '$BRANCH'; merge into main first (git checkout main && git merge --ff-only $BRANCH)" >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "✗ uncommitted changes; commit them first" >&2; git status --short --untracked-files=no; exit 1; }

git fetch -q origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  if git merge-base --is-ancestor origin/main HEAD; then
    echo "→ pushing main ($(git rev-list --count origin/main..HEAD) new commits)"
    git push origin main
  else
    echo "✗ local main and origin/main have diverged; pull/rebase first" >&2; exit 1
  fi
fi

echo "→ updating $DEPLOY_HOST:$DEPLOY_DIR to $(git log --oneline -1)"
ssh -t "$DEPLOY_HOST" "cd '$DEPLOY_DIR' && deploy/update.sh $*"
