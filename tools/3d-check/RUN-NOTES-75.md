# Plan 75 run notes (Dec 15 2026): the Church of the Puritans

Approved 7:20pm ET (PLAN-75.md = plans/plan-75-landmarks-draft9.md). Built in a cloud clone on feat/3d-church-puritans from main 0bb7384.

## Steps
0. Measurements (1b34c40): landmarks75.csv and landmarks75.png. LPC LP-1624 and LP-2259 give no height, so the anchor is Spingler's cornice in the Smillie print at 14.0 m, scaled on each church vertical (front-south corners). Photo vs Smillie ratios to the gable peak: south tower -6.7%, spire -6.4%, gable eave -0.4%, north tower +2.9%, rose +5.1% (stop rule 15%). Stephen approved the picture 8:02pm ET.
1. Red (4689659): L1-L3 and the changed P2, H2, H4 pins. On the plan-74 page P2, H2, H4, L1, L2, L3 failed; the other 21 passed (F6 1.98).
2. Green: buildChurch in the page (one non-indexed mesh, 11 pieces, 621 vertices, 207 triangles; slots roof, stone wall, gable face).

## Deviation from the plan (approved by Stephen, Dec 15 9:11pm ET)
- H2's church top is the church's highest point, 27.04 m, not the spire apex the plan names. The measured spire apex (25.55 m) is lower than the north tower (26.79 m). 27.04 m is the top of the north tower's corner pinnacles, which are only 0.25 m tall (read from a 2.5 px difference in the print). No finial, as the plan says.

## Build choices the plan left open
- Clip rule: a ring vertex on a cut line is kept only where a neighbour is strictly inside; this drops vertex 21 from the gable (it only touches the cross cut), so the gable is a clean 4-corner block.
- Pinnacles are 0.6 m squares set inward from each pinned corner, 0.25 m tall (both images show only low corner blocks).
- Gable roof follows the gable piece itself (front gable on the face edge, so the face and its gable are one surface); nave roof is the pinned rectangle, overhanging the buttress jogs.
- About: a new paragraph names the church as the one exception to the by-material rule; plan 73's pinned sentence is unchanged.
- ?focus=51400003 puts the camera at 50 m (others stay at 40 m).

## S1: full check runs
| Run | Result | F6 median ratio |
|---|---|---|
| 1 | 27/27 | 1.93 |
| 2 | 27/27 | 1.94 |
| 3 | 27/27 | 1.92 |
| 4 | 26/27 (F6) | 2.04 |
| 5 | 27/27 | 1.96 |
F6 on this 2-core cloud machine is near its line for the unchanged page too: main before any change scored 2.04 (fail) and 1.98 in the red run. Earlier sessions measured 1.72-1.87 on other machines. The church adds 207 triangles.

## Review (fresh agent, static, rebuilt the geometry in node): PASS WITH FIXES
Folded:
- Major: sky showed through a slit under both nave eaves (roof eaves on the rectangle, walls set back 0.8-1.4 m). Stone eave closers now fill from each nave wall top up to the roof.
- Major: H2 change moved under "Deviation from the plan" above; Stephen asked.
- Major: door shape and stone colour are one source (Smillie): now said on the card and in About; roof colour called a guess.
- Minor: spire base overhung the south tower's 1.2 m front recess (hole seen from below): base underside added.
- Minor: L1 now also checks the check's own pieces against landmarks75.csv (back cut point and normal, the 4 piece areas, the pinnacle back corners); L2 checks flipY.
- Minor: spire profile is the mean of the two images and renders nearly straight; comment corrected (photo near straight, Smillie more flared).
- Minor: F6 4 of 5 (below).
After the fold: one full run, 26/27, F6 2.13 (all others pass).

## F6 on this machine
Same-session probe, old page (main 0bb7384) vs new page, 5 interleaved pairs each, F6's own method: old median 2.02 (2.12, 2.03, 1.80, 2.02, 1.98), new median 2.05 (2.05, 2.05, 1.98, 2.06, 2.04). The unchanged page fails F6 here too; the church adds about 1.5 percent. A rerun on Stephen's PC before merge would settle it.

## Screenshots for Stephen's look
`node tools/3d-check/shots75.mjs` writes shot75-west.png, shot75-front.png and shot75-south.png.
