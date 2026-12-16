#!/bin/sh
# Plan 78 S0 cloud tests. Run from tools/unreal: sh tests/run_cloud_tests.sh   (prints one line per test; exit 0 = all as expected)
fail=0
expect() { want=$1; shift; out=$("$@" 2>&1 | head -1); case "$out" in $want*) echo "ok   $want  $*";; *) echo "BAD  wanted $want: $* -> $out"; fail=1;; esac; }
expect PASS python3 check.py data/blocks-1854.json data/test-correct.gltf
expect PASS python3 check.py data/blocks-1854.json data/test-correct-verify.json
for f in data/wrong/*.gltf; do expect FAIL python3 check.py data/blocks-1854.json "$f"; done
out=$(python3 diff.py data/blocks-1854.json data/blocks-1854-changed.json | tail -1); case "$out" in PASS*) echo "ok   diff $out";; *) echo "BAD  diff -> $out"; fail=1;; esac
expect FAIL python3 check.py data/blocks-1854-changed.json data/test-correct.gltf
# verify_level.py on a fake Unreal (both triangle-order conventions, and the flipped smoke build)
for wind in cw ccw; do
  for page in data/blocks-smoke.json data/blocks-1854.json; do
    FAKE_PAGE=$page FAKE_WIND=$wind PYTHONPATH=tests/fakemod python3 verify_level.py --out /tmp/p78-verify.json >/dev/null
    expect PASS python3 check.py $page /tmp/p78-verify.json
  done
  FAKE_PAGE=data/blocks-smoke.json FAKE_WIND=$wind FAKE_FLIP=1 PYTHONPATH=tests/fakemod python3 verify_level.py --out /tmp/p78-verify.json >/dev/null
  expect FAIL python3 check.py data/blocks-smoke.json /tmp/p78-verify.json
done
python3 tests/adv/make_adv.py | grep -E "^(R-.*FAIL|W-.*PASS)" && { echo "BAD  reviewer extra files"; fail=1; } || echo "ok   reviewer extra files (R pass, W fail)"
exit $fail
