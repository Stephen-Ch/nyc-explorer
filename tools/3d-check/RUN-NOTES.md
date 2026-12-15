# Plan 69 run notes (scheduled build, Dec 15 2026)

Run started 14:18 UTC, building finished 14:24 UTC (well inside the 105-minute limit). One build attempt, one fix round, one internal review.

## Steps
- **B1** — PASSED. The repo was already cloned in the session's working folder (the `add_repo` tool was not in this session's tools, but fetch and push to Stephen-Ch/nyc-explorer worked). Fetched and checked out `feat/3d-sample-1854` at 441521f (starting kit). P1: clip sha256 `cb88ff9c…3b74f9` matches the plan; 610 features.
- **B2** — PASSED.
  - `npm ci` at the repo root; playwright-core present; Chrome at /usr/bin/google-chrome.
  - Red first: `tools/3d-check/check.mjs` failed with no page (P2–P6 failed, P1 passed). Commit **a6822bd**.
  - Built `apps/web-mvc/wwwroot/3d/union-square-1854.html`. The first run failed P2c twice. The check's heading formula was wrong (fixed in the check). The street view was mostly flat sky and ground, so only 8.9% of pixels changed. Fix: a plain 10 m ground grid, labelled in About as "for scale" and not historical data. Then all proofs passed. Commit **505a72f** (pushed).
- **B3** — Internal review (fresh subagent, read the real diff, ran the check, looked at the screenshot): **PASS WITH FIXES**, 0 blockers, 0 majors, 5 minors + 1 nit. Fix round applied:
  - Fixed: pointercancel/lostpointercapture now reset the drag, and only the left mouse button drags or clicks.
  - Fixed: in `?view=overview` and `?focus` the controls line now says it is a fixed view.
  - Fixed: the P3 check needs each colour at 0.5% or more (it used to pass on a single pixel).
  - Fixed: the P6 code scan now also bans WebSocket, EventSource, sendBeacon and "http".
  - Fixed: the heading comment in check.mjs (nit).
  - **Not applied:** raise the overview camera from 400 m to 520 m because the top and bottom building rows are cropped. The plan pins "400 m above the origin", so I kept it. That is Stephen's call.
  - Commit **b372a79**.
- **Final proof run after the last change** (screenshot remade): all passed, see below.
- **B4** — this file, the push and the draft PR.

## Proofs (final run, after the last change)
| Proof | Result | Detail |
|---|---|---|
| P1 | passed | sha256 matches; 610 features |
| P2 | passed | ?focus + centre click on 51398609, 51398627 and 51400003: each card has the id, street, number (if any), materials, "Outline: Perris atlas 1854 (NYPL, CC0)" and "Height: estimated" |
| P2b | passed | mesh id set = json id set (610/610, 0 missing/extra/dup); all 5 pinned ids are 0.00 m off on centre, width and depth; street order holds |
| P2c | passed | starts at (-21.1, 1.70, 22.1) facing north; W for 2 s moved 12.3 m north at 1.70 m; D for 1 s turned 96°; 19.0% of pixels changed |
| P3 | passed | 610 building meshes counted by the check; brick+wood cover 22.4% (brick 21.1%, wood 1.3%); console clean |
| P6 | passed | no HTML sinks, storage or network APIs in the page; 15 requests, 0 to other hosts or paths; 0 cookies; page/json/three answer 200 with text/html, application/json and text/javascript |
| P4 | see PR | this file + draft PR with the reviewer verdict |
| P5 | passed | branch checked before every push; base main; changed paths are only the approved 10 files |

## Notes for Stephen
- `data:` URLs are allowed by the request check. The page uses an inline `data:,` favicon so it never asks for /favicon.ico, and the check decodes screenshots in a blank page from data URLs. Neither touches the network.
- Unrelated: two files under `tools/db-pull/` showed as modified in the session's checkout before the run started (CRLF-style whole-file diffs). They were not staged or committed.
- Screenshot: `tools/3d-check/screenshot.png` (overview, 400 m, buildings only).
- Page URL once merged: `/3d/union-square-1854.html` (no nav link). Locally: serve `apps/web-mvc/wwwroot` and open `/3d/union-square-1854.html`.
- Run the check: `node tools/3d-check/check.mjs` from the repo root.
