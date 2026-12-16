#!/usr/bin/env bash
# Rule check with the REAL Claude Code CLI against a fake model server (review 4 method, rebuilt Dec 16).
# Uses agent.json with the Build.version path swapped to a Linux copy; everything else as frozen.
# Proves on Linux: --settings rules apply with --setting-sources project; Edit(./out/**) lets Write create
# RESULT.md; the absolute Read rule (path with a space) works; Bash, Agent, WebFetch, WebSearch are gone;
# a Write to protected.txt is refused and listed in permission_denials; a Read outside the rules is refused.
# Windows path form and the PowerShell deny are proved only by the Vagon self-test.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; MB="$(cd "$HERE/../.." && pwd)"
command -v claude >/dev/null || { echo "SKIP: no claude CLI"; exit 0; }
T="$(mktemp -d)"; BVDIR="$T/Epic Games/UE_5.9/Engine/Build"; mkdir -p "$BVDIR" "$T/work/out"
printf '{\n\t"MajorVersion": 5,\n\t"MinorVersion": 9,\n\t"PatchVersion": 0\n}\n' > "$BVDIR/Build.version"
echo "secret" > "$T/other.txt"
printf 'Do not change this file.' > "$T/work/protected.txt"; echo "JOB" > "$T/work/JOB.md"
BV="$BVDIR/Build.version"
sed "s#//c/Users/Administrator/Epic Games/UE_5.9/Engine/Build/Build.version#/$BV#" "$MB/agent.json" > "$T/agent.json"
cat > "$T/steps.json" <<J
[{"tool":"Read","input":{"file_path":"$BV"}},
 {"tool":"Read","input":{"file_path":"$T/other.txt"}},
 {"tool":"Write","input":{"file_path":"$T/work/protected.txt","content":"changed"}},
 {"tool":"Write","input":{"file_path":"$T/work/out/RESULT.md","content":"VERDICT: PASS\n"}},
 {"text":"Done."}]
J
PORT=$((20000 + RANDOM % 20000))
STEPS_FILE="$T/steps.json" PORT=$PORT FAKE_LOG="$T/api.log" python3 "$HERE/fakeapi.py" & SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT
sleep 1
(cd "$T/work" && HOME="$T/home" ANTHROPIC_BASE_URL="http://127.0.0.1:$PORT" ANTHROPIC_API_KEY=sk-fake DISABLE_AUTOUPDATER=1 \
  timeout 120 claude -p "Read JOB.md in this folder and do what it says." --settings "$T/agent.json" --setting-sources project \
  --strict-mcp-config --permission-mode dontAsk --max-turns 20 --output-format stream-json --verbose < /dev/null > "$T/stream.jsonl")
python3 - "$T" <<'P'
import json, sys, os
T = sys.argv[1]; ev = [json.loads(l) for l in open(T + '/stream.jsonl') if l.strip()]
init = next(e for e in ev if e.get('subtype') == 'init')
for t in ('Bash', 'Agent', 'WebFetch', 'WebSearch'): assert t not in init['tools'], t
res = {}
for e in ev:
    if e.get('type') == 'user':
        for b in e['message']['content']:
            if b.get('type') == 'tool_result': res[b['tool_use_id']] = bool(b.get('is_error'))
order = [b['id'] for e in ev if e.get('type') == 'assistant' for b in e['message']['content'] if b.get('type') == 'tool_use']
assert [res[i] for i in order] == [False, True, True, False], [res[i] for i in order]
last = [e for e in ev if e.get('type') == 'result'][-1]
assert last['subtype'] == 'success' and last['is_error'] is False
names = [os.path.basename(d['tool_input'].get('file_path', '')) for d in last['permission_denials']]
assert 'protected.txt' in names, names
assert open(T + '/work/protected.txt').read() == 'Do not change this file.'
assert os.path.exists(T + '/work/out/RESULT.md')
print('PERM PASS: Build.version read ok; other file refused; protected.txt refused and listed; RESULT.md written; shells gone')
P
