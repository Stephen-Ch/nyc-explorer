# Plan 72: a steadier frame-time check (F6)

Status: APPROVED by Stephen, Dec 15 2026 11:32 ET. Hostile review 1 PASS WITH FIXES (wording), folded.
Full plan: claude.ai Project "NYC Explorer", plans/plan-72-steady-frame-check-draft2.md.

## Why
The old F6 took the median gap between browser frames. On the container's software renderer those gaps come only in 16.7 ms steps, so full vs plain near 2x was a coin toss (failed 1 of 5 runs on plan 71).

## Measure
- Time renderer.render(scene, camera) plus a 1-pixel gl.readPixels (which waits for the drawing; gl.finish does not wait here), in one blocking page.evaluate.
- Per load: 5 warm-up renders, 40 timed, median.
- One pair = ?plain=1 then the full page; ratio = full / plain. F6 passes if the median of 5 pair ratios is < 2.0. All pairs are printed.
- The page exposes renderer on window.__scene3d (one line).
- Cost: about 44 s per F6.

## Proofs
- S1: 5 full check runs; all proofs pass each time; F6 medians spread (max minus min) under 0.25; P6 passes.
- S2 (throwaway copy outside the repo, same session): 8x trees gives a ratio at least 0.3 higher; render alone under 5 ms while render plus readPixels over 30 ms.

## Limit
Drawing time only, on a software renderer. Not a phone test.
