# AI mailbox (plan 80)

Cloud Claude posts a job in the private repo Stephen-Ch/nyc-mailbox; Claude Code on the Vagon computer runs it with nobody there; the cloud check judges the evidence and posts the next job. Plan: NYC Explorer project doc `plans/plan-80-ai-mailbox-draft6.md`.

Frozen after S0 (hashes in `HASHES.txt`, checked by the tests and by bootstrap):

| File | Runs where | Does |
|---|---|---|
| bootstrap.ps1 | Vagon, Windows PowerShell 5.1 | gets pinned PowerShell 7, MinGit, Node (SHA256 checked) and the files below into C:\p80, starts the watcher |
| watcher.ps1 | Vagon, PowerShell 7 | asks for the token (hidden, memory only), self-test with the real Claude Code, then polls the mailbox, runs jobs, pushes evidence, shuts down |
| agent.json | Vagon | Claude Code's only rules: edit out/, read Build.version; shells, web, agents, MCP and protected.txt denied |
| cloud-check.mjs | cloud (and Vagon self-test, `local` mode) | judges each job: PASS / FAIL / BLOCKED, one SUMMARY.md line each; job-1 PASS posts job-2 |
| job-text.md | both | the job text, with ACCEPT criteria, for the self-test, job-1 and job-2 |

## Run-day line (Stephen pastes into Windows PowerShell on Vagon)
Replace COMMIT with the full 40-character main commit after the S0 PR is merged (Claude gives the exact line on run day):

    $c='COMMIT'; iwr -UseBasicParsing "https://raw.githubusercontent.com/Stephen-Ch/nyc-explorer/$c/tools/mailbox/bootstrap.ps1" -OutFile "$env:TEMP\p80-bootstrap.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\p80-bootstrap.ps1" -Commit $c

Then paste the token when asked and wait for `SELF-TEST PASS` (about 2 minutes). On `SELF-TEST FAIL`, stop the computer and send a photo of the screen.

## Cloud commands (inside a clone of nyc-mailbox, which holds copies of cloud-check.mjs and job-text.md)
- `node cloud-check.mjs` check results, add SUMMARY lines, post job-2 after job-1 PASS, push to main
- `node cloud-check.mjs post-decoys` then `node cloud-check.mjs post-job1` (run day, P6 decoys first)
- `node cloud-check.mjs local <folder>` judge one folder

## Tests
`tools/mailbox/tests/run.sh` (node 20+, git, pwsh 7.4; no global git config): P0 fake round trip, P0b wrong cases, P6 decoys, frozen-file checks.
`tools/mailbox/tests/permkit/run-perm.sh`: agent.json rules with the real Claude Code CLI against a fake model server (Linux paths).
Not provable here: Windows PowerShell 5.1 download behaviour, the `//c/...` rule form and the PowerShell deny on Windows. The Vagon self-test proves those before the loop starts.

Mailbox extras the watcher adds: `vagon/WATCHER-SESSION.log` (start, SKIP lines for expired or done jobs, REFUSED lines, SHUTDOWN reason).
