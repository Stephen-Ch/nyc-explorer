# Plan 74 run notes (Dec 15 2026)

Approved 4:31pm ET (PLAN-74.md). Built in a cloud clone on feat/3d-house-fronts from main dfbf86f.

## Steps
0a. `node tools/3d-check/front74.mjs` writes front74.csv, front74.json and front74.png. 58 houses, 51 stoops, 55 doors, 66 window runs, k 0.734 to 1.302. Fresh-agent check of the picture: PASS WITH FIXES (one code comment corrected). Window counts as review 3 said: Nos. 16, 18, 22, 32, 34 get 2 per storey, 51398837 gets 1, No. 20 gets 4, 24, 26, 28, 30 get 3.
0b. Cost probe (the real page changes, not committed at the time): F6 medians 1.75, 1.72, 1.67 (stop line 1.90).
1. Red (dee6a5d): D1-D5 and the About wording in check.mjs, pinned from front74.json. On the plan-73 page D1-D5 and H4 failed; the other 18 passed (F6 1.65).
2. Green (cda325a): Design 1-6 in the page. All 24 proofs passed in 5 full runs.
3. Fresh-agent code review: PASS WITH FIXES, folded (see Review).

## Build choice the plan left to the build
- No. 20 (51402607): the Design 4 bay rule puts its door on the short flat run (edges 3+4); that stoop's back corner runs into its own bow wall and points 32 degrees off the street. Pinned instead: the bow run's right-hand window (run 0+1+2, window 2), clear and 1.7 degrees off the street (DOOR_OVERRIDE in front74.mjs). Its two runs are only 0.16 m apart in depth, so the bay rule is borderline there.
- Tints are set as sRGB multipliers, so the shade on screen is about the pinned figure.
- Door end alternates along each row; No. 6's door points toward the shop at No. 8, so it has no partner door (allowed by the rule).

## S1: full check runs (all 24 proofs passed every time)
| Run | F6 median ratio |
|---|---|
| 1 | 1.80 |
| 2 | 1.81 |
| 3 | 1.87 |
| 4 | 1.74 |
| 5 | 1.72 |
After the review fold: one more full run, all 24 passed, F6 1.84.

## Review (fresh agent, static only): PASS WITH FIXES
Folded:
- Major: the top face of every detail box was wound downward, so with a one-sided material stoop treads and cornice and door-head tops were not drawn. quad() now winds each face along its own normal.
- Major: cornices and door heads had no underside (seen from the street). Boxes off the ground now get one.
- Minor: D4 now checks for that (every triangle faces its stored normal; every cornice has an underside). Proven: on the pre-fold page it failed (1,440 faces against their normal, 92 cornices without an underside).
- Minor: D4 doors now must sit on their pinned window and against their own wall.
Left: D4 does not measure stoop and door sizes (the plan does not ask; the reviewer read them in the code). Two surrounds run 0.01 m past a wall corner (Nos. 30 and 18): no visible effect.

## Screenshots for Stephen's look
`node tools/3d-check/shots74.mjs` writes shot74-east.png, shot74-west.png and shot74-north.png from the same spots as shot73-*.png.
