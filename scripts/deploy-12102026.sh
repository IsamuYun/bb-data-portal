#!/usr/bin/env bash
# Release 2026-12-10, run on your own computer: self-check, push main, update the server, verify the new features.
# Code only — the server's database, media and .env stay as they are (no database migration in this release).
# Docs: docs/upgrades/deploy-12102026.md
#
#   DEPLOY_HOST=deploy@your-server scripts/deploy-12102026.sh              # asks on the server before applying
#   DEPLOY_HOST=deploy@your-server scripts/deploy-12102026.sh -y           # no prompt
#   scripts/deploy-12102026.sh --schedule 168                              # also turn on the weekly latest-batch update
#   scripts/deploy-12102026.sh --schedule 0                                # turn the schedule off again
#   scripts/deploy-12102026.sh --verify                                    # only run the checks against the server
#
# DEPLOY_HOST / DEPLOY_DIR can be put in .deploy.local (git-ignored), see docs/update-code-only.md.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .deploy.local ] && source .deploy.local
DEPLOY_HOST="${DEPLOY_HOST:?set DEPLOY_HOST=user@server (or put it in .deploy.local)}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/bb-data-portal}"

SCHEDULE=""; VERIFY_ONLY=0; PASS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --schedule) SCHEDULE="${2:?--schedule needs a number of hours (0 = off)}"; shift ;;
    --verify) VERIFY_ONLY=1 ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) PASS+=("$1") ;;
  esac
  shift
done
[ -z "$SCHEDULE" ] || [[ "$SCHEDULE" =~ ^[0-9]+$ ]] || { echo "✗ --schedule takes whole hours, e.g. 168" >&2; exit 2; }

say() { printf '\n\033[1m→ %s\033[0m\n' "$*"; }
die() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
remote() { ssh "$DEPLOY_HOST" "cd '$DEPLOY_DIR' && $1"; }

if [ "$VERIFY_ONLY" != 1 ]; then
  say "self-check (typecheck + tests)"
  pnpm typecheck
  pnpm test

  # The release must be in the commit being deployed: a forgotten `git add` would deploy the old code.
  for f in apps/web/src/lib/latest/batch.ts apps/web/src/lib/latest/schedule.ts apps/web/src/app/api/sync/latest/route.ts \
           "apps/web/src/app/(admin)/jobs/latest-card.tsx" docs/upgrades/deploy-12102026.md; do
    git cat-file -e "HEAD:$f" 2>/dev/null || die "$f is not committed; commit the release first (see docs/upgrades/deploy-12102026.md)"
  done

  say "push + update the server"
  scripts/push-update.sh ${PASS[@]+"${PASS[@]}"}
fi

if [ -n "$SCHEDULE" ]; then
  say "schedule: LATEST_BATCH_EVERY_HOURS=$SCHEDULE in the server's .env"
  # Replace the line when present, append otherwise; then recreate web so it reads the new value.
  remote "if grep -q '^LATEST_BATCH_EVERY_HOURS=' .env; then sed -i 's/^LATEST_BATCH_EVERY_HOURS=.*/LATEST_BATCH_EVERY_HOURS=$SCHEDULE/' .env; else printf '\nLATEST_BATCH_EVERY_HOURS=$SCHEDULE\n' >> .env; fi && docker compose up -d web"
  say "waiting for web to come back"
  for _ in $(seq 1 36); do
    remote "docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \$(docker compose ps -q web)" 2>/dev/null | grep -q '^healthy$' && break
    sleep 5; printf '.'
  done
  echo
fi

say "verify"
FAIL=0
check() { if [ "$2" = "$3" ]; then echo "  ✓ $1"; else echo "  ✗ $1 (got '$2', expected '$3')"; FAIL=1; fi; }
http() { remote "docker compose exec -T web node -e \"fetch('http://127.0.0.1:3000$1').then(r=>console.log(r.status)).catch(()=>console.log('down'))\"" 2>/dev/null | tr -d '\r'; }
check "live commit is local HEAD" "$(remote 'git rev-parse --short HEAD')" "$(git rev-parse --short HEAD)"
check "health endpoint" "$(http /api/health)" "200"
# New in this release: the built route file exists only in an image built from the new code.
check "latest-batch task is in the running image" "$(remote "docker compose exec -T web sh -c 'test -e apps/web/.next/server/app/api/sync/latest/route.js && echo yes || echo no'" 2>/dev/null | tr -d '\r')" "yes"
echo "  • schedule on the server: LATEST_BATCH_EVERY_HOURS='$(remote "docker compose exec -T web printenv LATEST_BATCH_EVERY_HOURS" 2>/dev/null | tr -d '\r' || true)' (empty = off)"
remote "docker compose logs --tail 60 web 2>&1 | grep -E '\[latest\]|rror' || true"

[ "$FAIL" = 0 ] || die "verification failed; see docs/upgrades/deploy-12102026.md (回滚: deploy/update.sh --rollback on the server)"
printf '\n\033[32m✓ release 2026-12-10 is live on %s\033[0m\n' "$DEPLOY_HOST"
echo "  next: open 任务 → 最新批次捐献者 → 查询最新批次; the full checklist is in docs/upgrades/deploy-12102026.md"
