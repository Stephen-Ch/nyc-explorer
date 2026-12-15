# Plan 72 run notes (Dec 15 2026)

Approved 11:32 ET. Built on feat/3d-park-accuracy (PR #42), after plan 71.

## Change
- check.mjs: F6 now times renderer.render plus a 1-pixel gl.readPixels, 5 warm-up and 40 timed renders per load, median per load; 5 pairs (plain, then full); passes if the median ratio is < 2.0.
- Page: window.__scene3d also exposes renderer (one line).

## S1: 5 full check runs (all 15 proofs passed in every run)
| Run | F6 median ratio | Pairs (full/plain ms = ratio) |
|---|---|---|
| 1 | 1.71 | 1.88, 1.67, 1.83, 1.58, 1.71 |
| 2 | 1.68 | 1.66, 1.65, 1.68, 1.86, 1.86 |
| 3 | 1.72 | 1.65, 1.52, 1.79, 1.75, 1.72 |
| 4 | 1.69 | 1.63, 1.68, 1.93, 1.71, 1.69 |
| 5 | 1.69 | 1.71, 1.69, 1.65, 1.70, 1.68 |

Spread of the medians: 0.04 (limit 0.25). P6 passed in every run. Full page about 77 to 93 ms per drawing, plain about 43 to 53 ms.

## S2: throwaway copies outside the repo, same session (review 1's script, /tmp/review72/rb2.mjs)
- Real page: median ratio 1.71. Copy with 8x trees (1,320 trees, 88k triangles): 3.21. Higher by 1.50 (need >= 0.3).
- Control: render alone 0.5 ms full, 0.4 ms plain (need < 5 ms); render plus readPixels about 80 ms full (need > 30 ms). render plus gl.finish: 0.7 ms, confirming gl.finish does not wait here.

## Notes
- The private artifact was not republished for this one-line test hook; it is republished from main after merge.
- Limit: drawing time on a software renderer only. Not a phone test.
