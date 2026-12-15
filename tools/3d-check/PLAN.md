# Plan 69 (draft 6): 3D sample, Union Square 1854, built in one scheduled session

Dec 15 2026. Status: APPROVED Dec 15 2026 (8:18am ET), Stephen: "yes, by material" (heights by material). Review 1 FAIL, review 2 FAIL, review 3 PASS WITH FIXES (all folded). ChatGPT round 1 REJECT (all folded); round 2 APPROVE WITH CHANGES (0 blockers, 4 major, 3 minor), all folded by the lead; no further round needed per ChatGPT. After review 2, Stephen chose (8:05am ET) to cut the chain of sessions: one scheduled session builds everything.
Asked by Stephen Dec 15: angel investors in spring, as soon as possible; a small 3D sample beside the web demo; built without him.
Idea gate: Go (Stephen, Dec 15). Unreal lab: Parked.
Marks: CHECKED, INFERRED, GUESS.
Risk: creates one scheduled task, so ChatGPT review follows. Code: new files only, on their own branch; no database, tracker, nightly or Program.cs change.

## Goal
610 selected atlas building outlines near Union Square (not a complete reconstruction of any block) as they stood in 1854, walkable in the browser, from real traced outlines, every building honestly labeled. Built by one scheduled session while Stephen does other work; it ends with a draft PR.

## What exists (CHECKED Dec 15)
- NYPL "Perris Atlas Footprints": 61,687 buildings from Perris' 1854 atlas, traced by NYPL librarians, CC0 (README.md and datapackage.json).
- Clip rule (pinned at approval): average of the outer ring's vertices with the closing vertex excluded, bounds inclusive, S 40.7335, N 40.7375, W -73.9935, E -73.9875 = 610. (Counting the closing vertex also gives 610 but swaps 2 buildings, so the rule is pinned.) Clip file sha256 cb88ff9c3a8f7ccc85b37669a2bd2961ca82d13c6bc3dae465c21ef4ff3b74f9; makeclip.py and an independent recount.py agree on the exact id set (CHECKED Dec 15 after approval).
- Fields: id, address, use, materials, class (fire-insurance class), "with stores under", some names as spelled in the atlas. No height or storey field.
- Alignment vs OpenStreetMap (review 1): 1 outline of 610 crosses a street centre line; odd/even sides agree on 6 streets. 14 overlapping pairs; 133 addresses with more than one outline.
- three.js extrusion of 610 outlines in this container: about 60 ms, 18 fps software graphics.
- App: Program.cs uses UseStaticFiles() with default types, so .html and .json in wwwroot are served and .geojson is not (INFERRED from ASP.NET defaults); CI fails any PR that edits Program.cs. No dotnet in the cloud container; Chrome at /usr/bin/google-chrome works with playwright-core.
- three 0.187.0 has no single-file build (three.module.js imports three.core.js); three 0.170.0 ships build/three.module.min.js as one file (692 KB), proven in review 1.
- 604 of the 610 outlines are safe to click at their vertex average (inside their own outline, no other outline there); 6 are not (CHECKED, shapely).
- Production core.footprint: 0 rows. Not touched.
- Walk start: a 100 m line due north from -73.99075, 40.7353 to -73.99075, 40.7362 (inside Union Square) crosses no outline (CHECKED, shapely, 3 m width).
- Source: NYPL Space/Time Directory dataset perris-atlas-footprints, downloaded Dec 15 2026 from https://s3.amazonaws.com/spacetime-nypl-org/datasets/perris-atlas-footprints/perris-atlas-footprints.zip (sha256 02c7f427880b09922bb66f7f5b72822f88c86c66d66329bf6aab718a12ba6d50); licence CC0 per its README.md and datapackage.json; ETL https://github.com/nypl-spacetime/etl-perris-atlas-footprints.

## Files (the whole change)
- apps/web-mvc/wwwroot/3d/union-square-1854.html (one page: script inline, imports the local three.js)
- apps/web-mvc/wwwroot/3d/union-square-1854.json (the clip)
- apps/web-mvc/wwwroot/3d/three.module.min.js (three 0.170.0 from npm, sha256 08fd7545d13d2c7fb65ab691530a802dafefd638596501854f267d0fb13c39e7)
- apps/web-mvc/wwwroot/3d/three.LICENSE.txt (the full MIT notice from the three 0.170.0 package; the min file holds only an SPDX line)
- tools/3d-check/check.mjs (outside tests/ so CI and typecheck ignore it)
- tools/3d-check/RUN-NOTES.md (what the run did; the record for P4)
- tools/3d-check/PLAN.md (this plan), tools/3d-check/makeclip.py (how the clip was made) and tools/3d-check/recount.py (independent P1 recount)
- tools/3d-check/screenshot.png (the check's screenshot, for Stephen's look)
URL: /3d/union-square-1854.html. No nav link from the main app.

## Proof first
P1 Data is the real clip. Proof: sha256 of the committed json equals the sha256 written in this plan's starting kit, and it holds 610 features. Could lie only if the kit was wrong; the kit is made and recounted in the planning session before the task exists.
P2 Honest labels. Proof: the page has a ?focus=<id> option that puts the camera straight down, 40 m above that building's vertex average; check.mjs opens ids 51398609 (brick, 860 Broadway), 51398627 (wood, 862 Broadway) and 51400003 (Congregational Church, E 15th St), clicks the screen centre, and requires the card to contain that row's id, street, number (if any) and materials. The card prints data fields only, plus "Outline: Perris atlas 1854 (NYPL, CC0)", "Height: estimated", names "as written in the atlas".
P2b Buildings sit in the right places. Proof: each building mesh carries its source id. check.mjs requires the set of mesh ids to equal the 610 json ids exactly (no missing, no duplicates). It then checks 5 pinned ids: 51400311 (NW, W 16th St), 51401783 (NE), 51462761 (SW, 46 University Pl), 51403127 (SE, E 14th St), 51402625 (middle, 16 Fourth Ave). Formula (pinned; page and check both use it, the check with its own code): x = (lon + 73.9905) * cos(40.7355 deg) * 111320; z = -(lat - 40.7355) * 110540; metres, x east, z south, y up. For each id the check converts the outline's longitude/latitude bounding box with this formula and requires the mesh's world bounding box (x and z) to match it: centre within 1 m, width and depth within 1 m. The page must use the same pinned origin and axes; the check never reads the page's transform. Could lie if both use the same wrong formula: the formula is written in this plan, and the 5 ids' street order (Broadway west of Fourth Ave, 14th St south of 17th) is also asserted.
P2c Walkable. Proof: the page opens at street level by default, at the walk start, eye height 1.7 m, facing north, with a visible controls line ("W/S move, A/D or mouse turn"). check.mjs holds W for 2 s and requires the camera to move at least 2 m north and stay at 1.7 m; holds D for 1 s and requires the heading to change by at least 20 degrees; the canvas screenshot before and after must differ in at least 10% of pixels. Collision is out of scope (stated on the page).
P3 Page really renders buildings. Proof: the page exposes window.__scene3d.scene; check.mjs itself counts meshes tagged as buildings and requires 610 (a number the page reports about itself is not trusted). Before the screenshot, check.mjs hides everything except the canvas; with ?view=overview (a fixed camera 400 m above the origin looking straight down, used only for P3 and the review screenshot), pixels within 30 of the brick colour plus the wood colour must cover at least 5% of the canvas, and each colour must appear. Console clean except favicon 404 and GPU-stall warnings. Could lie if the page drew coloured shapes that are not buildings: the mesh count and the P2 clicks tie the pixels to real buildings.
P4 Built without Stephen. Proof: RUN-NOTES.md lists each step with its result and the commit SHA; the draft PR exists; one fresh reviewer verdict on the real diff is in the PR body.
P6 Safe page. Proof: a code check finds no innerHTML, outerHTML, insertAdjacentHTML or document.write in the page; all data strings go in with textContent. The page makes no requests except its own json and three file (check.mjs records every request and fails on any other host or path), no app API calls, no cookies or storage.
P5 Main work untouched. Proof: before each push the run checks it is on feat/3d-sample-1854 (never main); the PR base is main; a changed-path check lists only the 10 approved paths in the Files list. Merge and deploy stay with Stephen. After merge the page is public at its URL (no link to it); Stephen decides that at merge.

## Scope
In: the page, walk with keyboard and mouse, click for a card, About panel (sources, estimated heights, "a few outlines overlap", walk-through allowed).
Banner (always visible): "Historical building outlines; heights and appearance are illustrative." About panel also gives the clip bounds and selection rule.
Out: touch controls, story links, other eras, facades, Unreal, any database or tracker write, nav link, frame-rate target, OpenStreetMap data.
Heights (GUESS, labeled): by material. brick or stone, brick: 3 storeys; wood or framed: 2; unknown or other: 2; 3.5 m per storey. Colour by material.

## Steps
A. Planning session, after Stephen's yes:
 1. Make the clip with makeclip.py, recount with the second script, record sha256 and count here.
 2. Push branch feat/3d-sample-1854 from main with the starting kit: the clip json, three 0.170.0 three.module.min.js and three.LICENSE.txt, this plan as tools/3d-check/PLAN.md, makeclip.py, recount.py.
 3. Probe: create a one-time scheduled task in the same environment whose only job is: add_repo with push access, push one empty commit to a new branch probe-69, open a draft PR from it with gh api, then close that PR and delete the branch. Confirm its approval setting is automatic first. If the probe fails, stop and bring the reason to Stephen; no build task is made.
 4. If the probe passed: create the build task (prompt below), run once, about 1 hour later at :17, approval setting automatic.
B. The scheduled session (one run, the task ends itself after firing):
 1. add_repo with push access; clone; check out feat/3d-sample-1854; check P1. If P1 fails, skip to B4.
 2. npm ci at the repo root (check.mjs imports playwright-core from there, executablePath /usr/bin/google-chrome, no new package.json). Serve with python3 -m http.server --bind 127.0.0.1 from apps/web-mvc/wwwroot; check.mjs loads http://127.0.0.1:<port>/3d/union-square-1854.html and requires 200 responses with the right content types for the page, json and three file. Add the page. Red first: check.mjs fails with no page; commit. Then build until check.mjs passes P2 and P3; commit.
 3. Internal review: a fresh subagent reads the real diff and the screenshot (a second pass, not independent approval; Stephen's look and any ChatGPT read of the PR are the outside review). One fix round at most.
 Budget: one build attempt, one fix round, one internal review, and 2 hours in total: building stops at 105 minutes; the last 15 minutes are for the final proof run, RUN-NOTES, commit, push and PR. If the session is cut off before the PR exists, the run counts as incomplete (Stephen sees no PR and the task history shows the run).
 After the last change of any kind (including reviewer fixes), rerun every proof (P1, P2, P2b, P2c, P3, P6) and remake the screenshot. Any failed or not-run proof means BLOCKED.
 4. Commit screenshot.png if one exists, and RUN-NOTES listing each proof as passed, failed or not run (RUN-NOTES names the earlier commits; the PR shows the last), push, open a draft PR with gh api, body = result, reviewer verdict, screenshot path, anything left. If anything failed, the PR title starts BLOCKED.
C. Stephen: 10-minute look at the screenshot or the page, then merge or say what to change.

## Scheduled task prompt (draft)
"NYC Explorer plan 69 build. Repo Stephen-Ch/nyc-explorer, branch feat/3d-sample-1854. Read tools/3d-check/PLAN.md on that branch and do its steps B1 to B4 exactly, nothing else. Never touch main, Program.cs, tests/, the database, the Google tracker or any scheduled task. One build attempt, one fix round, one internal review; stop building at 105 minutes and use the last 15 for B4. Use textContent for all data strings; no requests to any other host. Always finish by pushing RUN-NOTES.md and opening a draft PR (title starting BLOCKED if anything failed). Do not run after Dec 31 2026."

## Way back
Close the PR and delete the branch. The task ends itself after its one run.

## Changes from ChatGPT round 2
- M1: street level is the default; ?view=overview camera for P3 and the screenshot.
- M2: build stops at 105 minutes; 15 minutes kept for reporting and the PR; a cut-off run counts as incomplete.
- M3: full proof rerun and a new screenshot after the last change; failed or not-run proof = BLOCKED.
- M4: P6 safe page: textContent only, no other hosts, no API calls, cookies or storage.
- m1: 5 ids, formula and bounding-box comparison pinned.
- m2: sha256 of the NYPL zip and the three file recorded; full MIT notice shipped as three.LICENSE.txt (9 files).
- m3: screenshot only if one exists; RUN-NOTES lists each proof as passed, failed or not run.

## Changes from ChatGPT round 1
- B1: P2b spatial check: all 610 ids match exactly; 5 spread buildings placed within 1 m by the check's own conversion with a pinned origin and axes; street order asserted.
- B2: P2c walk test: fixed start inside Union Square (path checked clear), move and turn checks, controls line on screen.
- B3: probe task proves push and draft PR in the scheduled environment before the build task is made; no build task if it fails.
- M1: wording is "610 selected atlas outlines"; bounds and rule in the About panel.
- M2: always-visible banner that heights and appearance are illustrative.
- M3: branch check before every push, PR base main, changed-path check; merge and deploy human only; public URL noted for Stephen.
- M4: loopback python static server rooted at wwwroot, response and content-type checks.
- M5: budget in the prompt: one attempt, one fix round, one internal review, 2 hours.
- m1: NYPL source URL, download date, licence evidence and ETL link recorded; makeclip.py committed.
- m2: the run's reviewer called an internal review.
- m3: screenshot kept in the commit (cloud PR artifacts do not persist); no other extras.

## Changes from review 3
- M1: three pinned to 0.170.0 single file, put in the starting kit; file list now the real 8 files.
- M2: check.mjs counts meshes itself, hides the page's overlay, pinned colour tolerance 30 and 5% coverage.
- M3: ?focus is a straight-down camera; 3 test ids pinned from the 604 safe ones.
- m1: P1 failure goes to B4 (PR still opened). m2: screenshot committed. m3: RUN-NOTES names earlier commits only. m4: card match pinned (id, street, number, materials). m5: playwright-core from npm ci at repo root.

## Changes from review 2
- Chain cut (Stephen's choice): one run_once task, so no locks, loops or STOP logic.
- B1: starting kit (branch, plan copy, clip, sha256) pushed before the task exists; task prompt written in the plan.
- B2: one run, ends itself; end date in the prompt; approval setting checked when the task is made; ledger replaced by RUN-NOTES kept in the PR.
- M1: P3 counts real meshes and checks material colours in the screenshot.
- M2: one .html file and .json (served by default static files); no Program.cs change.
- M3: checks in tools/3d-check/.
- M4: steps rewritten in one place.
- m1: centre = vertex average (610). m2: BLOCKED in PR title. m3: notes in PR body. m4: one reviewer at the end; build and tests in one step. m5: ?focus=<id> for the click test. m6: notifications left at default.

## Fact-check
- CHECKED: data facts, clip rule and count, 604 safe click ids and the 3 pinned ids, no storey field, Program.cs static files and CI guard, three 0.170.0 single file, Chrome path.
- INFERRED: .json served and .geojson not (ASP.NET default type list); the page will be reachable at /3d/union-square-1854.html locally.
- CHECKED: walk-start path clear; NYPL zip and three file hashes; the 5 pinned ids are among the safe outlines.
- GUESS: heights; automatic approval available for these tasks; the build fits in 2 hours. The probe turns the push-and-PR guess into a fact before the build is scheduled.

## Note after approval (Dec 15, 8:25am ET)
- A1 found the two clip scripts used slightly different centre rules (same count, 2 buildings swapped). The rule is now pinned as makeclip.py's; recount.py added (10 files). Walk path and all 8 pinned ids rechecked on the final clip: still clear and safe.
- Stephen asked for pictures, illustrations and descriptions for realism: that is a separate follow-on plan, not part of plan 69.
