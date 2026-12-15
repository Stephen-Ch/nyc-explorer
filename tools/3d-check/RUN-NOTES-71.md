# Plan 71 run notes (Dec 15 2026, built in a live session with Stephen)

Approved 10:53 ET. Branch feat/3d-park-accuracy from main (b158e47). Code facts in the plan confirmed against the page before building.

## Steps
1. Red (commit 0932765): K1, K2, K3, K5 added and F3 changed per K4. K1, K2, K3 and K5 failed; everything else passed. Fixed a check helper on the way: distToSeg returned NaN for zero-length (vertical) fence edges.
2. Build (commit f1f8c8c): walks to the fence, 4 gates with 8 posts, 12 m jet, open space, 165 trees in rows, About line, WallUV comment.
   - The first open space (a Shape built with absarc) drew nothing, because addFlat uses 1 curve segment. No proof caught it; K2 now checks the open-space mesh exists with radius 25 m.
   - A full disc then covered the basin water from above (polygon offset). It is now a ring from 15 to 25 m.
   - Fence steps went from 720 to 1440 so the fence ends near the posts.
   - The extra trees cost about 10 ms a frame on the container's software renderer (mean over 3 s, 6 runs: about 88 ms vs 77 ms on main; plain about 51 ms). Crowns changed from Icosahedron(3, 1) to Dodecahedron(3, 0) and trunks from 8 to 6 sides: about 83 ms.
3. Internal review: PASS WITH FIXES, 1 major, 4 minors. Applied:
   - Fence ends missed the posts at the east and west gates by about 0.19 m. The gap cut is now 1.75 m, so the fence ends inside the posts. K1 nearest fence edge: 1.99, 1.92, 1.99, 1.92 m (need >= 1.5).
   - PLAN-71.md now says ring, not disc, and lists the extra K2 assert.
   - The K2 open-space centre comes from the OVAL constants, not literals.
   - The jet reads as a frosted white spike: accepted for a static, labelled estimate.
   - Major, F6 margin: see below. Not fixed by loosening the limit.

## Counts (match review 2's independent script)
165 crowns: 58 ring row, 64 sidewalk row, 43 walk rows. Closest two crowns 6.68 m apart (pairs facing across a walk excepted). The walk line cuts a gap through the south and west tree rows (accepted, plan m6).

## F6 after all fixes: 5 full runs
| Run | All proofs | F6 full vs plain (median, ms) |
|---|---|---|
| 1 | 15/15 | 83.4 vs 50.0 |
| 2 | 14/15 | 100.0 vs 50.0 (fails at exactly 2.0x) |
| 3 | 15/15 | 99.9 vs 66.6 |
| 4 | 15/15 | 100.0 vs 50.0 (passes by a hair) |
| 5 | 15/15 | 100.0 vs 66.6 |

The renderer reports frame times in 16.7 ms steps, so the median can only be 50, 66.6, 83.4 or 100 ms. Mean frame times put the real ratio near 1.6x. F6 as written is a coin toss whenever the plain run lands on 50 ms. Plan 70 hit the same edge once. **Needs Stephen's decision before merge:** keep F6 and cut more cost, or approve a steadier measure (for example the mean of renderer.render plus gl.finish over N frames) through its own small plan.

## Screenshots
- screenshot.png (overview): the gravel ring round the basin, walks to the gates, tree rows.
- screenshot-park.png (K6): from the south gate along the long axis. Compare with Smillie's 1849 view: https://heald.nga.gov/mediawiki/images/archive/4/4a/20160210151336%210476.jpg
