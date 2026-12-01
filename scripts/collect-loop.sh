#!/bin/sh
# Container entry point: run the collectors every COLLECT_EVERY_MIN minutes, forever.
# run-all.ts already decides which collectors are due, so a short interval is cheap.
set -u
if [ ! -f "$DATA_DIR/locations.json" ]; then
  echo "Seeding $DATA_DIR from the image's data folder"
  cp -R /app/seed-data/. "$DATA_DIR"/
fi
while true; do
  node collectors/run-all.ts || echo "collect run failed (exit $?); trying again next round"
  sleep $(( ${COLLECT_EVERY_MIN:-10} * 60 ))
done
