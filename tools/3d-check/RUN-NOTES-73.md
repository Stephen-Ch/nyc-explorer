# Plan 73 run notes (Dec 15 2026)

Approved 3:10pm ET (PLAN-73.md). Built in a cloud clone on feat/3d-house-heights from main 29fac05.

## Steps
1. Red (commit 0cedc09): H2, H3, H4, T1 added to check.mjs with the 58 ids, profiles, colours, labels, source lines, height sentences, material names and About sentences pinned in check.mjs from the plan. On main: the 15 earlier proofs passed; H2, H3, H4 and T1 failed.
2. Green (commit eee15e8): HOUSES and PROFILES constants, houseTexture() (one drawing function with basement, storeys, attic, shop and colour), heights in full and plain views, card lines (Height, How sure, Sources), both About sentences rewritten. window.__scene3d also exposes showCard (one word) so H4 can read all 58 cards without 58 page loads.
3. Fresh-agent code review: PASS WITH FIXES (no blockers). Folded in commit 3 (see Review below).

## Build choices the plan left open (GUESS look, for Stephen's look)
- Windows at 1.3, 3.9 and 6.5 m in each 7.8 m, 1.0 by 1.8 m, dark green shutters 0.4 m each side.
- Basement band: 2 small windows (0.8 by 0.6 m) and the 1.2 by 1.5 m door in the middle bay.
- Profile C (Broadway 862-868, no basement): street storey has a door in the middle bay and 2 windows.
- Brownstone #7a5644, cream #e4d8bc, stone #b8b0a0, sign band #4f4034. Roofs stay the old brick roof colour.
- Card source lines are the plan's wording, lightly expanded into sentences (e.g. "row prints" names Bachmann and Bornet).

## H3 scan (scan73.py)
Review 4's r4/scan.py was lost with its cloud workspace, so it was rewritten from the H3 rule: a non-wood outline is a hit when a straight line of 60 m or less from a point on its outline (sampled every metre) to the park oval (1,440 points) crosses no other outline. 67 hits (distance printed = shortest clear line, after the review fold; the scan takes about 30 s). Every one is a listed house or named under Not changed, after adding 3 that this scan found and the plan did not name:
- 51399989: small brick workshop (Industrial) behind Broadway 19.
- 51400567: East 15th St No. 24, side street west of the Broadway row.
- 51423573: Broadway 845, south of 14th St, with stores.
All three keep the old guess. Four listed houses have no clear line under this scan (Fourth Ave 2 and 4, Broadway 866 and 868); they stay listed as the plan says.

## S1: 5 full check runs (all 19 proofs passed in every run)
| Run | F6 median ratio |
|---|---|
| 1 | 1.76 |
| 2 | 1.74 |
| 3 | 1.82 |
| 4 | 1.76 |
| 5 | 1.74 |
Run 3 overlapped the reviewer's own run, which may explain its higher number. After the review fold: one more full run, all 19 passed, F6 1.80.

## Screenshots for Stephen's look
`node tools/3d-check/shots73.mjs` writes shot73-east.png (east row from the park), shot73-west.png (west row) and shot73-north.png (north side with the Everett House). Compare with the Bornet, Bachmann and Hayward prints.

## Review (fresh agent, after the green commit): PASS WITH FIXES
Folded:
- About: "They are not drawings" now reads "All these facades, the 58 included, are not drawings of the real buildings." The pinned sentence in check.mjs changed with it. Note: this pinned sentence was edited after the red commit (wording only; also an earlier wording fix: "58 listed houses, those facing the square plus Broadway 862 to 868").
- No. 3 card now names the row sources it relies on (Daytonian on No. 35; row prints and the later atlas No. 27), as Best reading requires.
- T1 stronger: windows counted on every window storey of each profile, and the wall colour (brick, brown, cream) checked in a strip between windows. H4 fails if a house card still shows the old "Height: estimated" line. T1 reads a copy of each texture canvas (willReadFrequently), because repeated reads on the page's canvas printed a browser warning that the console check counts.
- scan73.py prints the shortest clear line, not the first found.
- Page tidy: dead seed term removed; house meshes drop the by-material storeys field; HOUSES number column marked notes only.
- tools/db-pull/*.cmd show line-ending changes in a fresh clone (known, tool notes Dec 9); not staged.
Left for Stephen (from the plan, not the build):
- Spingler (Nos. 5, 7) labelled Two sources (Smillie, Bornet), but the plan's Rule counts Bornet as a row print. 51398833 labelled Two sources though its sources may disagree with the atlas. Keep, or relabel Best reading.
- Broadway 845 (51423573, 14th St corner, with stores, 56 m from the oval) is under Not changed; include it in a later plan?
- No. 6 shows atlas use "Industrial"; Everett House and Spingler cards don't name the building beyond the atlas name.
