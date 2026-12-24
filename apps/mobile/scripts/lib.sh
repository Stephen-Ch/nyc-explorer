# Shared by check-android.sh and check-ios.sh. $LOG is the phone's log, still being written.
PRETEND_LAT=40.7359
PRETEND_LON=-73.9906

# wait_for "text" seconds [times it must have appeared, normally 1]
wait_for() {
  local end=$((SECONDS + $2))
  until [ "$(grep -c "$1" "$LOG")" -ge "${3:-1}" ]; do
    if [ $SECONDS -ge $end ]; then
      echo "STOP: waited $2 seconds for: $1"
      return 1
    fi
    sleep 2
  done
}

# require name ["detail"]: the check must say OK, and must never have said FAIL.
require() {
  if grep -q "SELFCHECK $1 FAIL" "$LOG" || ! grep -q "SELFCHECK $1 OK ${2:-}" "$LOG"; then
    echo "FAIL $1"
    FAILED=1
  else
    echo "PASS $1"
  fi
}
