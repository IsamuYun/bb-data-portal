#!/usr/bin/env bash
# Code-only update on the server: pull new code, rebuild the web image, restart. Data is never synced or replaced —
# the pgdata / media / exports volumes and .env stay as they are; the boot step only applies new DB migrations + seed.
#
#   deploy/update.sh                 update to origin/main (asks before applying)
#   deploy/update.sh -y              no prompt (used by scripts/push-update.sh)
#   deploy/update.sh -r <ref>        update to a branch / tag / commit instead (e.g. -r v1.2 or -r 2311129)
#   deploy/update.sh --rebuild       rebuild + restart even when the code is already current (first run after a manual git pull)
#   deploy/update.sh --rollback      go back to the commit that was live before the last update (code only)
#   deploy/update.sh --status        show the live commit and the update history
#
# Env: SKIP_BACKUP=1 skips the pre-update DB dump; HEALTH_TIMEOUT (seconds, default 300); KEEP_DUMPS (default 10).
# Docs: docs/update-code-only.md
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"

REF="origin/main"; YES=0; MODE=update; REBUILD=0
while [ $# -gt 0 ]; do
  case "$1" in
    -y|--yes) YES=1 ;;
    -r|--ref) REF="${2:?-r needs a ref}"; shift ;;
    --rebuild) REBUILD=1 ;;
    --rollback) MODE=rollback ;;
    --status) MODE=status ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

set -a; [ -f .env ] && source .env; set +a
PGUSER="${POSTGRES_USER:-bb}"; PGDB="${POSTGRES_DB:-bb}"
STATE_DIR="$ROOT/.deploy"; HISTORY="$STATE_DIR/history.log"
DUMP_DIR="$ROOT/backups/pre-update"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-300}"; KEEP_DUMPS="${KEEP_DUMPS:-10}"
mkdir -p "$STATE_DIR"

say()  { printf '\n\033[1m→ %s\033[0m\n' "$*"; }
die()  { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
confirm() { [ "$YES" = 1 ] && return 0; read -r -p "$1 [y/N] " a; [ "${a:-}" = y ] || die "cancelled"; }
short() { git rev-parse --short "$1"; }

if [ "$MODE" = status ]; then
  echo "live commit: $(git log --oneline -1)"
  echo "web image:   $(docker compose images web 2>/dev/null | tail -n +2 || true)"
  echo; echo "history (time  from → to  result):"; tail -n 15 "$HISTORY" 2>/dev/null || echo "  (none yet)"
  exit 0
fi

# ---- preflight -------------------------------------------------------------------------------------------------------
[ -f .env ] || die ".env not found in $ROOT"
[ -f docker-compose.yml ] || die "docker-compose.yml not found — wrong directory?"
docker compose ps -q postgres | grep -q . || die "postgres container is not running (docker compose up -d first)"
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  git status --short --untracked-files=no
  die "the server checkout has local changes to tracked files; commit them in the repo or 'git stash' them first"
fi
FREE_GB="$(df -Pk "$ROOT" | awk 'NR==2 {print int($4/1024/1024)}')"
[ "$FREE_GB" -ge 3 ] || die "only ${FREE_GB} GB free on disk; the image build needs ~3 GB (try: docker image prune -f)"

OLD="$(git rev-parse HEAD)"

if [ "$MODE" = rollback ]; then
  PREV="$(awk '$NF=="ok" {print $2}' "$HISTORY" 2>/dev/null | tail -1)"
  [ -n "$PREV" ] || die "no successful update in $HISTORY to roll back from"
  [ "$(git rev-parse "$PREV")" != "$OLD" ] || die "already on $(short "$PREV")"
  TARGET="$PREV"
  say "rollback: $(short "$OLD") → $(short "$TARGET") (code only; the database keeps its current schema and data)"
else
  say "fetching"
  git fetch --prune --tags origin
  TARGET="$(git rev-parse "$REF^{commit}")" || die "unknown ref: $REF"
  if [ "$TARGET" = "$OLD" ] && [ "$REBUILD" != 1 ]; then echo "already up to date at $(git log --oneline -1) (use --rebuild to rebuild anyway)"; exit 0; fi
  git merge-base --is-ancestor "$OLD" "$TARGET" || echo "⚠ $REF is not a descendant of the live commit (going sideways / backwards)"
fi

# ---- what changes ----------------------------------------------------------------------------------------------------
say "changes $(short "$OLD") → $(short "$TARGET")"
[ "$TARGET" = "$OLD" ] && echo "(code unchanged; rebuilding the image from the current checkout)"
git log --oneline --no-decorate "$OLD..$TARGET" | head -30
MIGRATIONS="$(git diff --name-only --diff-filter=A "$OLD" "$TARGET" -- 'packages/db/drizzle/*.sql' || true)"
EXT_CHANGED="$(git diff --quiet "$OLD" "$TARGET" -- apps/extension || echo yes)"
ENV_CHANGED="$(git diff --quiet "$OLD" "$TARGET" -- .env.example docker-compose.yml deploy/docker-compose.prod.yml || echo yes)"
[ -n "$MIGRATIONS" ] && { echo; echo "new database migrations (applied automatically on boot):"; echo "$MIGRATIONS" | sed 's/^/  /'; }
[ "$MODE" = rollback ] && [ -n "$(git diff --name-only --diff-filter=A "$TARGET" "$OLD" -- 'packages/db/drizzle/*.sql')" ] \
  && echo "⚠ the live code added migrations that the old code does not know; see docs/update-code-only.md (回滚)"
[ -n "$EXT_CHANGED" ] && echo "• the browser extension changed: re-download the zip from Settings and reload it in chrome://extensions"
[ -n "$ENV_CHANGED" ] && echo "• .env.example / compose files changed: compare with your .env before continuing (git diff $(short "$OLD") $(short "$TARGET") -- .env.example)"
confirm "apply this update?"

# ---- DB dump (safety net for migrations; media is not touched by an update) ------------------------------------------
if [ "${SKIP_BACKUP:-0}" != 1 ]; then
  say "database dump before update"
  mkdir -p "$DUMP_DIR"
  DUMP="$DUMP_DIR/$(date +%Y%m%d-%H%M%S)-$(short "$OLD").sql.gz"
  docker compose exec -T postgres pg_dump -U "$PGUSER" -d "$PGDB" --no-owner --no-privileges | gzip > "$DUMP"
  chmod 600 "$DUMP"
  echo "  $DUMP ($(du -h "$DUMP" | cut -f1))"
  ls -1t "$DUMP_DIR"/*.sql.gz 2>/dev/null | tail -n +"$((KEEP_DUMPS + 1))" | xargs -r rm -f
fi

# ---- switch code -----------------------------------------------------------------------------------------------------
say "checking out $(short "$TARGET")"
if [ "$MODE" = update ] && [ "$REF" = origin/main ]; then
  git checkout -q main
  git merge -q --ff-only origin/main || die "local main has diverged from origin/main; resolve on the server by hand"
else
  git checkout -q --detach "$TARGET"
fi
log_result() { echo "$(date '+%F %T')  $(short "$OLD") $(short "$TARGET")  $1" >> "$HISTORY"; }

# ---- build first (the old container keeps serving), then swap --------------------------------------------------------
say "building web image (the site stays up meanwhile)"
if ! docker compose build web; then
  git checkout -q --detach "$OLD"; log_result build-failed
  die "build failed; code switched back to $(short "$OLD"), the running site was not touched"
fi
say "restarting web (boot applies migrations + seed)"
docker compose up -d web

# ---- wait for healthy ------------------------------------------------------------------------------------------------
say "waiting for health check (up to ${HEALTH_TIMEOUT}s)"
CID="$(docker compose ps -q web)"; STATUS=starting; waited=0
while [ "$waited" -lt "$HEALTH_TIMEOUT" ]; do
  STATUS="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CID" 2>/dev/null || echo gone)"
  [ "$STATUS" = healthy ] && break
  [ "$STATUS" = unhealthy ] || [ "$STATUS" = exited ] && break
  sleep 5; waited=$((waited + 5)); printf '.'
done
echo
docker compose logs --tail 40 web | grep -E '\[boot\]|seed|rror' || true

if [ "$STATUS" != healthy ]; then
  log_result "unhealthy($STATUS)"
  echo; docker compose logs --tail 80 web
  die "web is '$STATUS' after the update. Roll back the code with: deploy/update.sh --rollback
   (if a migration broke the data, restore the dump: see docs/update-code-only.md, 回滚)"
fi
if [ "$MODE" = rollback ]; then log_result rolled-back; else log_result ok; fi

say "cleanup"
docker image prune -f >/dev/null && echo "  dangling images removed"
printf '\n\033[32m✓ live at %s\033[0m\n' "$(git log --oneline -1)"
