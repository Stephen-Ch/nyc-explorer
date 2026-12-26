#!/bin/sh
# Plan NYE-1 step 1: run the unchanged exporter once per era on the party copies. Usage: export-all.sh <work dir>
set -e
W="$1"; O="$W/out"; R="$(cd "$(dirname "$0")/../.." && pwd)"
for e in 1852 1877 1902; do
  node "$R/tools/stories-export/export.mjs" --story-list "$O/story-list-$e.txt" --stories "$O/STORIES-party.csv" \
    --story-text "$O/STORY_TEXT-party.csv" --points "$O/party-points.csv" --latlon "$O/party-latlon.csv" \
    --era-names "$W/in/pc/plan41/era-names.csv" --index "$O/INDEX-party.csv" \
    --extra-interests "$R/tools/stories-export/extra-interests.csv" --out "$O/stories.$e.v1.json"
done
