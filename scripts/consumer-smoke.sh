#!/usr/bin/env bash
# What a consumer gets from npm, proven outside the monorepo.
#
# Packs every published package, scaffolds an app with the packed CLI
# in a directory no workspace encloses, and installs the tarballs in
# place of the registry's versions — no `--link-workspace`, no
# `workspace:*`, no tsconfig reaching back into this tree. Then:
#
#   1. the bare scaffold type-checks, builds, and answers 401 on
#      /api/assistant (composition root, auth, execution boundary);
#   2. every registry item installs through the packed CLI's
#      `intelligo sync`, and `sync --check` finds no drift;
#   3. the full app type-checks, builds, serves /registry-smoke and
#      redirects an unauthenticated /dashboard to login;
#   4. with SMOKE_DATABASE_URL naming an empty Postgres database: the
#      packed CLI migrates it and reports nothing pending, a person
#      signs up over HTTP, and a chat turn runs on the stub model.
#
# Expects `pnpm turbo build` and `pnpm registry:build` to have run.
# Steps 1 to 3 need no database: nothing in them queries one.
#
# Usage: scripts/consumer-smoke.sh [work-dir]   (default: a mktemp dir)
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=${1:-$(mktemp -d)}
TARBALLS="$WORK/tarballs"
APP="$WORK/consumer"
APP_PORT=3100

step() { echo; echo "=== $*"; }
fail() { echo "consumer-smoke: $*" >&2; exit 1; }

# Build-time configuration only; nothing connects to these.
export DATABASE_URL=postgresql://consumer:consumer@localhost:5432/unused
export BETTER_AUTH_SECRET=consumer_smoke_secret_000000000000000000000000
export CRON_SECRET=consumer_smoke_secret_000000000000000000000000
export NEXT_PUBLIC_APP_URL=http://localhost:$APP_PORT
export NEXT_TELEMETRY_DISABLED=1
# The smoke app runs in production mode with no email key: say so, as a
# deployment without email must.
export EMAIL_PROVIDER=console

servers=()
cleanup() {
  for pid in ${servers[@]+"${servers[@]}"}; do kill "$pid" 2>/dev/null || true; done
  # `next start` serves from a child process that outlives its parent;
  # stop whatever holds the app's port, and nothing else.
  lsof -ti "tcp:$APP_PORT" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null || true
}
trap cleanup EXIT

rm -rf "$TARBALLS" "$APP"
mkdir -p "$TARBALLS"

step "pack"
for dir in "$ROOT"/packages/*/; do
  [ "$(node -p "require('$dir/package.json').private === true")" = "true" ] && continue
  (cd "$dir" && pnpm pack --pack-destination "$TARBALLS" >/dev/null)
done
ls "$TARBALLS"

step "scaffold with the packed CLI"
mkdir -p "$WORK/cli"
tar -xzf "$TARBALLS"/intelligo-dev-cli-*.tgz -C "$WORK/cli"
(cd "$WORK/cli/package" && pnpm install --prod --ignore-scripts --no-lockfile >/dev/null)
node "$WORK/cli/package/dist/bin.js" create "$APP"
cd "$APP"

# The scaffold's own pnpm settings are what a consumer installs with:
# build scripts declined, `pnpm add` allowed at the root. Every
# @intelligo-dev/* then resolves to this tree's tarball — pnpm 9 and 10
# read overrides from package.json, pnpm 11 only from the workspace file.
grep -q '^allowBuilds:' pnpm-workspace.yaml || fail "the scaffold wrote no pnpm build approvals"
grep -q '^ignore-workspace-root-check=true' .npmrc || fail "the scaffold's .npmrc does not allow pnpm add at the root"
node - "$TARBALLS" <<'EOF'
const fs = require("fs");
const path = require("path");
const dir = process.argv[2];
const overrides = {};
for (const file of fs.readdirSync(dir)) {
  const m = file.match(/^intelligo-dev-(.+)-\d+\.\d+\.\d+.*\.tgz$/);
  if (m) overrides[`@intelligo-dev/${m[1]}`] = `file:${path.join(dir, file)}`;
}
const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
manifest.pnpm = { ...manifest.pnpm, overrides };
fs.writeFileSync("package.json", JSON.stringify(manifest, null, 2) + "\n");
const yaml = [
  "overrides:",
  ...Object.entries(overrides).map(([k, v]) => `  "${k}": "${v}"`),
];
fs.appendFileSync("pnpm-workspace.yaml", yaml.join("\n") + "\n");
EOF
pnpm install --no-frozen-lockfile

# The installed packages must be the tarballs, not what npm serves.
version=$(node -p "require('$ROOT/packages/core/package.json').version")
installed=$(node -p "require('./node_modules/@intelligo-dev/core/package.json').version")
[ "$installed" = "$version" ] || fail "@intelligo-dev/core resolved to $installed, not the packed $version"

probe() {
  local url=$1 method=${2:-GET} code=000
  for _ in $(seq 1 30); do
    if [ "$method" = POST ]; then
      code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url" \
        -H 'content-type: application/json' -d '{"prompt":"ping"}' || true)
    else
      code=$(curl -s -o /dev/null -w '%{http_code}' "$url" || true)
    fi
    [ "$code" != "000" ] && break
    sleep 2
  done
  echo "$code"
}

start() {
  # The stub chat model refuses in a production build unless allowed.
  INTELLIGO_ALLOW_STUB_MODEL=1 pnpm exec next start --port "$APP_PORT" >"$WORK/next-$1.log" 2>&1 &
  servers+=($!)
}

stop() {
  cleanup
  servers=()
}

step "the bare scaffold type-checks, builds and boots"
pnpm exec tsc --noEmit
pnpm exec next build
start bare
code=$(probe "http://localhost:$APP_PORT/api/assistant" POST)
stop
echo "unauthenticated /api/assistant answered $code"
[ "$code" = "401" ] || fail "expected 401 from /api/assistant, got $code"

step "every registry item installs through the packed CLI"
# `intelligo sync` installs from the registry packed into the CLI — the
# pages of the same release as the packages — one `shadcn add` per item
# in requires.json order, then `--check` proves nothing drifted.
items=$(node -e 'console.log(Object.keys(require(process.argv[1]).items).join(" "))' "$ROOT/packages/registry/requires.json")
pnpm exec intelligo sync intelligo $items --force >"$WORK/sync.log" 2>&1 \
  || { tail -30 "$WORK/sync.log"; fail "intelligo sync failed"; }
# The generated maintenance and jobs routes build with the rest:
# templates are not type-checked anywhere else.
pnpm exec intelligo add maintenance >/dev/null || fail "intelligo add maintenance failed"
pnpm exec intelligo add jobs >/dev/null || fail "intelligo add jobs failed"
tail -2 "$WORK/sync.log"
pnpm exec intelligo sync --check || fail "intelligo sync --check reports drift right after a sync"
pnpm install --no-frozen-lockfile

step "the full app type-checks, builds and boots"
pnpm exec tsc --noEmit
pnpm exec next build
start full
# The default locale carries no prefix, so /registry-smoke is canonical.
page=$(probe "http://localhost:$APP_PORT/registry-smoke")
dashboard=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT/dashboard" || true)
stop
echo "/registry-smoke answered $page, unauthenticated /dashboard answered $dashboard"
[ "$page" = "200" ] || fail "expected 200 from /registry-smoke, got $page"
case "$dashboard" in
  302 | 303 | 307 | 308) ;;
  *) fail "expected /dashboard to redirect to login, got $dashboard" ;;
esac

if [ -n "${SMOKE_DATABASE_URL:-}" ]; then
  step "an empty database: the packed CLI migrates it, a person signs up and a chat turn runs"
  export DATABASE_URL=$SMOKE_DATABASE_URL
  origin="http://localhost:$APP_PORT"
  pnpm exec intelligo migrate || fail "intelligo migrate failed on an empty database"
  pnpm exec intelligo migrate --check || fail "intelligo migrate --check reports pending migrations right after a migrate"

  start signed-in
  probe "$origin/registry-smoke" >/dev/null
  jar="$WORK/cookies.txt"
  rm -f "$jar"
  signup=$(curl -s -o "$WORK/sign-up.json" -w '%{http_code}' -c "$jar" \
    -X POST "$origin/api/auth/sign-up/email" \
    -H 'content-type: application/json' -H "origin: $origin" \
    -d "{\"name\":\"Consumer Smoke\",\"email\":\"smoke-$(date +%s)-$$@example.test\",\"password\":\"Consumer-Smoke-1\"}" || true)
  [ "$signup" = "200" ] || { cat "$WORK/sign-up.json" 2>/dev/null; stop; fail "expected 200 from sign-up, got $signup"; }
  grep -q 'session_token' "$jar" || { stop; fail "the sign-up set no session cookie"; }

  conversation=$(node -e 'console.log(crypto.randomUUID())')
  turn=$(curl -s -o "$WORK/turn.txt" -w '%{http_code}' -b "$jar" --max-time 60 \
    -X POST "$origin/api/chat" \
    -H 'content-type: application/json' -H "origin: $origin" \
    -d "{\"id\":\"$conversation\",\"trigger\":\"submit-message\",\"messages\":[{\"id\":\"smoke-message-1\",\"role\":\"user\",\"parts\":[{\"type\":\"text\",\"text\":\"ping from the consumer smoke\"}]}]}" || true)
  stop
  echo "sign-up answered $signup, the chat turn answered $turn"
  [ "$turn" = "200" ] || { head -c 600 "$WORK/turn.txt" 2>/dev/null; fail "expected 200 from /api/chat, got $turn"; }
  # The stub model's reply arrives a word at a time, and the turn ends.
  grep -q '"type":"text-delta"' "$WORK/turn.txt" \
    || { head -c 600 "$WORK/turn.txt"; fail "the chat turn's stream carries no text"; }
  grep -q '"type":"finish"' "$WORK/turn.txt" \
    || { tail -c 600 "$WORK/turn.txt"; fail "the chat turn's stream did not finish"; }
else
  echo
  echo "SMOKE_DATABASE_URL is not set: the migrate, sign-up and chat-turn steps were skipped"
fi

echo
echo "consumer-smoke: ok ($version, from tarballs, outside the monorepo)"
