#!/usr/bin/env bash
# Re-derive every stored build under the current RENDERER_VERSION.
#
# Needed whenever the dump format or renderer semantics change: the store
# records which renderer produced each build and `ingest` republishes the ones
# that are behind. That is exactly what this loops over, so it resumes cleanly
# after a reboot, a kill, or a SIGSTOP.
#
#   scripts/rederive.sh
#
# Tunables (environment):
#   DANTE_REDERIVE_BATCH        builds per round        (default 400)
#   DANTE_REDERIVE_BUDGET_MS    wall clock per round    (default 60 min)
#   DANTE_REDERIVE_BUDGET_BYTES bytes per round         (default 8 GB)
#   DANTE_TIMING_FILE           per-build timing CSV    (default rederive-timing.csv)
#
# Pause / resume:
#   kill -STOP -- -<pgid>   /   kill -CONT -- -<pgid>
#
# One writer per store: a second ingest would fight the append-only guard.
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG="${DANTE_REDERIVE_LOG:-$REPO/rederive.log}"
TIMING="${DANTE_TIMING_FILE:-$REPO/rederive-timing.csv}"
BATCH="${DANTE_REDERIVE_BATCH:-400}"
BUDGET_MS="${DANTE_REDERIVE_BUDGET_MS:-3600000}"
BUDGET_BYTES="${DANTE_REDERIVE_BUDGET_BYTES:-8000000000}"

cd "$REPO/ingestion" || exit 1

if pgrep -f "scripts/ingest.ts --rerender" > /dev/null; then
  echo "an ingest is already running — refusing to start a second writer" >&2
  exit 1
fi

# A hard shutdown during an index write can leave index.json truncated. The
# committed copy is the last good one; every bundle it names is still in git,
# so restoring it costs re-derivation, never corruption.
if ! python3 -c "import json,sys; json.load(open('../data/store/index.json'))" 2>/dev/null; then
  echo "index.json is not valid JSON — restoring the committed copy" >&2
  git -C "$REPO" checkout -- data/store/index.json || exit 1
fi

round=0
while [ "$round" -lt 100 ]; do
  round=$((round + 1))
  out=$(DANTE_FORCE_IPV4=1 \
        DANTE_BUDGET_MS="$BUDGET_MS" \
        DANTE_BUDGET_BYTES="$BUDGET_BYTES" \
        DANTE_TIMING_FILE="$TIMING" \
        npx tsx scripts/ingest.ts --rerender --limit "$BATCH" 2>&1)

  rep=$(echo "$out" | grep -oE '[0-9]+ republished' | grep -oE '^[0-9]+')
  pub=$(echo "$out" | grep -oE '[0-9]+ published' | head -1 | grep -oE '^[0-9]+')
  skip=$(echo "$out" | grep -oE '[0-9]+ skipped' | grep -oE '^[0-9]+')
  echo "[$(date +%H:%M:%S)] round $round: republished=${rep:-0} skipped=${skip:-0}" >> "$LOG"
  echo "$out" | grep -E "FAILED|STANDING ALARM|invariants failed|CLI failed" | head -5 >> "$LOG"

  # A crashed ingest reports neither count. Treating that as "done" would end
  # the migration silently at whatever it had reached.
  if ! echo "$out" | grep -q "\[ingest\] done:"; then
    echo "[$(date +%H:%M:%S)] round $round: no summary — retrying" >> "$LOG"
    continue
  fi
  if [ "${rep:-0}" = "0" ] && [ "${pub:-0}" = "0" ]; then
    echo "DONE after $round round(s)" >> "$LOG"
    break
  fi
done

echo "re-derivation finished; see $LOG"
