#!/usr/bin/env bash
# Runs the test app on a running pretend Android phone, network off, and fails unless every check says OK.
# Usage: check-android.sh <apk> <folder for log and pictures>
set -euo pipefail
APK=$1
OUT=$2
APP=app.nycexplorer.trial
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
LOG=$OUT/android-log.txt
FAILED=0
source "$here/lib.sh"

adb install -r "$APK"
adb shell pm grant $APP android.permission.ACCESS_COARSE_LOCATION
adb shell pm grant $APP android.permission.ACCESS_FINE_LOCATION
adb shell settings put secure location_mode 3
adb shell cmd connectivity airplane-mode enable
# Just after start-up the phone can take a while to let go of its network.
offline=no
for i in $(seq 15); do
  if ! adb shell ping -c 1 -W 2 8.8.8.8 >/dev/null 2>&1; then offline=yes; break; fi
  adb shell cmd connectivity airplane-mode enable
  sleep 2
done
if [ $offline = no ]; then
  echo "STOP: the pretend phone still has a network"
  exit 1
fi

adb logcat -c
adb logcat > "$LOG" &
logcat=$!
# Keep sending the pretend location, as a real phone would.
(while true; do adb emu geo fix $PRETEND_LON $PRETEND_LAT >/dev/null 2>&1; sleep 2; done) &
geo=$!
trap 'kill $logcat $geo 2>/dev/null || true' EXIT

# tap "words on the link or button"
tap() {
  local xy tries
  for tries in 1 2 3 4 5; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
    adb exec-out cat /sdcard/ui.xml > "$OUT/ui.xml" || true
    xy=$(python3 "$here/find-on-screen.py" "$OUT/ui.xml" "$1") && break
    adb shell input swipe 500 1500 500 700
    sleep 2
  done
  [ -n "${xy:-}" ] || { echo "STOP: could not see '$1' on the screen"; return 1; }
  adb shell input tap $xy
}

adb shell am start -W -n $APP/.MainActivity
wait_for 'SELFCHECK first-page DONE' 120
adb exec-out screencap -p > "$OUT/android-first-page.png"

tap 'Open second page'
wait_for 'SELFCHECK second-page' 30
sleep 1
adb exec-out screencap -p > "$OUT/android-second-page.png"
adb shell input keyevent BACK
wait_for 'SELFCHECK back' 30 || true
# Results still arriving push the links down, so let the page finish before tapping.
wait_for 'SELFCHECK first-page DONE' 60 2

tap 'Open outside link'
sleep 5
front=$(adb shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' || true)
echo "In front after the outside link: $front"
if [ -n "$front" ] && ! grep -q "$APP" <<< "$front"; then
  echo "PASS outside-link"
else
  echo "FAIL outside-link"
  FAILED=1
fi

require map
require location "$PRETEND_LAT,$PRETEND_LON"
require no-outside-requests
require second-page
require back
grep -o 'SELFCHECK .*' "$LOG" || true
exit $FAILED
