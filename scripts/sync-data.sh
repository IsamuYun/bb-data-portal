#!/usr/bin/env bash
# Run on your own computer: send the donors this machine has and the server lacks (records, photos, reports,
# translations, hand edits) to the server as one incremental data package, and import it there.
#
#   scripts/sync-data.sh               compare with the server, build the package, show a preview, ask, import
#   scripts/sync-data.sh --dry-run     stop after the preview (nothing is written on the server)
#   scripts/sync-data.sh -y            no prompt
#   scripts/sync-data.sh --since 2026-12-01   skip the comparison: everything changed here since that day (or: last, all)
#   scripts/sync-data.sh --keep        keep the package file on the server after importing
#
# Import rules: a newer collection replaces an older one; hand edits and looks scores are only filled in where the
# server has none. Nothing is ever deleted on this machine. A copy of each package stays in backups/packages/.
# DEPLOY_HOST / DEPLOY_DIR: as for scripts/push-update.sh (.deploy.local). Docs: docs/data-sync.md
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .deploy.local ] && source .deploy.local
DEPLOY_HOST="${DEPLOY_HOST:?set DEPLOY_HOST=user@server (or put it in .deploy.local)}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/bb-data-portal}"

DRY=0; YES=0; KEEP=0; SINCE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    -y|--yes) YES=1 ;;
    --keep) KEEP=1 ;;
    --since) SINCE="${2:?--since needs a date (YYYY-MM-DD), 'last' or 'all'}"; shift ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '\n\033[1m→ %s\033[0m\n' "$*"; }
die() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
API=scripts/package-api.cjs
PKG_DIR=/data/exports/packages
# Call a package endpoint inside a web container: here, or on the server. Args: METHOD PATH [BODY_FILE in the container]
here()  { docker compose exec -T web node - "$@" < "$API"; }
there() { ssh "$DEPLOY_HOST" "cd '$DEPLOY_DIR' && docker compose exec -T web node - $(printf "'%s' " "$@")" < "$API"; }
field() { node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{const v=JSON.parse(s);console.log(process.argv[1].split(".").reduce((o,k)=>o==null?o:o[k],v)??"")})' "$1"; }

WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

# ---- 1. what to send -------------------------------------------------------------------------------------------------
if [ -n "$SINCE" ]; then
  say "building a package of everything changed here since: $SINCE"
  printf '{"since":"%s"}' "$SINCE" > "$WORK/body.json"
else
  say "reading what the server already has ($DEPLOY_HOST)"
  there GET /api/sync/package/state > "$WORK/state.json" || die "could not read the server's state (is it updated to a version with data packages?)"
  echo "  server: $(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1])).records).length)' "$WORK/state.json") donors"
  node -e 'const fs=require("fs");fs.writeFileSync(process.argv[2],JSON.stringify({remote:JSON.parse(fs.readFileSync(process.argv[1]))}))' "$WORK/state.json" "$WORK/body.json"
  say "building the package of what the server lacks"
fi
docker compose cp "$WORK/body.json" web:/tmp/package-body.json >/dev/null 2>&1
set +e; here POST /api/sync/package /tmp/package-body.json > "$WORK/built.json" 2> "$WORK/err"; rc=$?; set -e
if [ "$rc" = 3 ]; then printf '\n\033[32m✓ %s\033[0m\n' "$(cat "$WORK/err")"; exit 0; fi
[ "$rc" = 0 ] || die "building the package failed: $(cat "$WORK/err")"
NAME="$(field name < "$WORK/built.json")"
echo "  $NAME: $(field manifest.records < "$WORK/built.json") donors, $(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1])).manifest;console.log(Object.keys(m.files).length+" files, "+(m.bytes/1048576).toFixed(1)+" MB")' "$WORK/built.json")"
node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1])).problems;if(p.length)console.log("  ⚠ "+p.length+" local files missing, skipped:\n    "+p.slice(0,5).join("\n    "))' "$WORK/built.json"

# ---- 2. move it ------------------------------------------------------------------------------------------------------
mkdir -p backups/packages
docker compose cp "web:$PKG_DIR/$NAME" "backups/packages/$NAME" >/dev/null 2>&1
say "copying to the server ($(du -h "backups/packages/$NAME" | cut -f1))"
ssh "$DEPLOY_HOST" "mkdir -p '$DEPLOY_DIR/backups/packages'"
if command -v rsync >/dev/null; then rsync -e ssh --partial --progress "backups/packages/$NAME" "$DEPLOY_HOST:$DEPLOY_DIR/backups/packages/$NAME"
else scp "backups/packages/$NAME" "$DEPLOY_HOST:$DEPLOY_DIR/backups/packages/$NAME"; fi
there GET /api/sync/package > /dev/null   # makes sure the packages folder exists in the server's volume
ssh "$DEPLOY_HOST" "cd '$DEPLOY_DIR' && docker compose cp 'backups/packages/$NAME' 'web:$PKG_DIR/$NAME' && rm -f 'backups/packages/$NAME'" >/dev/null 2>&1
cleanup_remote() { [ "$KEEP" = 1 ] || ssh "$DEPLOY_HOST" "cd '$DEPLOY_DIR' && docker compose exec -T -u root web rm -f '$PKG_DIR/$NAME'" || true; }

# ---- 3. preview, confirm, import -------------------------------------------------------------------------------------
say "preview on the server (nothing written yet)"
there POST "/api/sync/package/$NAME/import?dryRun=1" > "$WORK/preview.json" || { cleanup_remote; die "preview failed"; }
echo "  $(field text < "$WORK/preview.json")"
if [ "$DRY" = 1 ]; then cleanup_remote; echo; echo "dry run: stopped before importing. The package is kept here: backups/packages/$NAME"; exit 0; fi
if [ "$YES" != 1 ]; then read -r -p "import this into $DEPLOY_HOST? [y/N] " a; [ "${a:-}" = y ] || { cleanup_remote; die "cancelled (nothing was written on the server)"; }; fi

say "importing"
there POST "/api/sync/package/$NAME/import" > "$WORK/done.json" || die "import failed part-way; it is safe to run this script again (already imported donors are skipped)"
echo "  $(field text < "$WORK/done.json")"
node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1])).summary;for(const p of s.problems)console.log("  ⚠ "+p);process.exit(s.problems.length?4:0)' "$WORK/done.json" && OK=1 || OK=0
cleanup_remote
if [ "$OK" = 1 ]; then printf '\n\033[32m✓ server is up to date with this machine\033[0m\n'; else printf '\n\033[33m! imported with problems (listed above)\033[0m\n'; exit 4; fi
