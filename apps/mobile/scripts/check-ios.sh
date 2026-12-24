#!/usr/bin/env bash
# Runs the test app on a pretend iPhone and fails unless the checks say OK.
# Not proven here: the outside link and swiping back, which nobody taps on this machine.
# Usage: check-ios.sh <path to .app> <folder for log and pictures>
set -euo pipefail
APP_PATH=$1
OUT=$2
APP=app.nycexplorer.trial
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
LOG=$OUT/ios-log.txt
FAILED=0
source "$here/lib.sh"

# A plain "iPhone 17"-style model: folding ones have two screens, so a picture needs to be told which.
phone=$(xcrun simctl list devices available --json | python3 -c '
import json, re, sys
devices = json.load(sys.stdin)["devices"]
phones = [d for runtime in sorted(devices) if "iOS" in runtime for d in devices[runtime] if re.fullmatch(r"iPhone \d+", d["name"])]
print(phones[-1]["udid"])')
xcrun simctl bootstatus "$phone" -b
xcrun simctl install "$phone" "$APP_PATH"
xcrun simctl privacy "$phone" grant location $APP
xcrun simctl location "$phone" set $PRETEND_LAT,$PRETEND_LON

: > "$LOG"
xcrun simctl launch --console-pty "$phone" $APP > "$LOG" 2>&1 &
launch=$!
trap 'kill $launch 2>/dev/null || true' EXIT

wait_for 'SELFCHECK first-page DONE' 180
xcrun simctl io "$phone" screenshot "$OUT/ios-first-page.png"
wait_for 'SELFCHECK all DONE' 60
xcrun simctl io "$phone" screenshot "$OUT/ios-after-browser-location.png"
wait_for 'SELFCHECK second-page' 30 || true
sleep 1
xcrun simctl io "$phone" screenshot "$OUT/ios-second-page.png"

require map-pieces
require map
require location "$PRETEND_LAT,$PRETEND_LON"
require no-outside-requests
require second-page
grep -o 'SELFCHECK .*' "$LOG" || true
exit $FAILED
