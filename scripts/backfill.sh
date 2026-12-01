#!/usr/bin/env bash
# Full-corpus backfill driver — batches the ingestion to stay inside the
# 6-hour Actions job limit and the ~50-min sweet spot per run.
#
#   ./scripts/backfill.sh [batch=100] [max-batches=0]
#
# Each iteration: dispatch ci with --limit <batch>, wait for completion,
# stop when a batch publishes 0 new builds (corpus complete) or a run fails
# (fail-stop: investigate before resuming — the append-only store means a
# failed batch leaves no partial state, just re-run the script).
#
# Log: backfill.log in the repo root. Background it:
#   nohup ./scripts/backfill.sh > backfill.log 2>&1 &
set -euo pipefail

BATCH="${1:-100}"
MAX="${2:-0}"
REPO=GetRektBoy724/project-dante
i=0

while :; do
  i=$((i + 1))
  if [ "$MAX" != "0" ] && [ "$i" -gt "$MAX" ]; then
    echo "backfill: reached max $MAX batches — stopping"
    break
  fi

  echo "=== batch $i (limit $BATCH) $(date -u +%H:%M:%S) ==="
  gh workflow run ci --repo "$REPO" -f limit="$BATCH"
  sleep 25

  RUN=$(gh run list --repo "$REPO" --limit 1 --json databaseId --jq '.[0].databaseId')
  echo "backfill: watching run $RUN"
  # fail-stop: a red run aborts the loop (set -e)
  gh run watch "$RUN" --repo "$REPO" --exit-status > /dev/null

  DONE=$(gh run view "$RUN" --repo "$REPO" --log 2>/dev/null \
    | grep -aoE '\[ingest\] done: [0-9]+ published' | grep -oE '[0-9]+' | head -1)
  echo "backfill: batch $i published ${DONE:-?} builds"

  if [ "${DONE:-0}" = "0" ]; then
    echo "backfill: nothing left to publish — corpus complete"
    break
  fi
done

echo "backfill: finished after $i batches at $(date -u +%H:%M:%S)"
