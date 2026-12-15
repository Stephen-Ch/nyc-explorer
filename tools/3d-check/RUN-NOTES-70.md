# Plan 70 run notes (Dec 15 2026, built in a live session with Stephen)

Approved 9:55am ET ("yes"). The build ran from about 9:55am to 10:10am ET. One build attempt, one fix round and one internal review.

## Steps
1. **Branch feat/3d-facades-park** was made from main (after the plan 69 merge).
   - The F2 view was chosen with a script on the real outlines: wood 51424327 and brick 51423569 on East 14th Street.
   - My first camera bearing was wrong: I averaged two angles across the 180 degree line. The red run showed the camera facing away, and I fixed the bearing to 192.5.
   - On-screen colours could only be measured once facades existed, so I pinned them in step 3. PLAN-70.md "Step 1 pins" records this.
2. **Red:** I added F1, F2, F3, F5 and F6 to check.mjs. F1, F2, F3 and F5 failed. F6 passed with nothing built, because there was nothing to slow the page. Commit **c0490e8**.
3. **Build:** 6 facade textures with metre wall UVs, then the park (grass, ring and axis paths, a 30 m fountain, picket fence ribbon, 80 trees). The F2 check now aims at the middle of the nearest wall instead of its corner. All proofs passed. Commit **6382ed4**.
4. **Internal review** (fresh subagent; it ran the check and looked at both screenshots): **PASS WITH FIXES**, 0 blockers, 1 major, 5 minors. All applied:
   - Major: flat park layers could flicker on real graphics cards. Fixed with a polygon offset on the grass and paths.
   - F2 could count shaded doors as windows. The pane tolerance is now 15.
   - F3 did not check that trees stay off paths and 5 m clear of the fountain. It now checks both.
   - Window rows broke on nearly straight walls. Wall UVs now run along each wall's own line.
   - The fountain's stone rim was not visible from above. It is now one lathe mesh with a stone rim around the water.
   - PLAN-70.md has the step 1 pins, and this file now exists.
   - Commit **9c8a187**.
5. **F6 margin:** after the fixes, one rerun failed F6 at exactly 2.0x (100 ms vs 50 ms). Frame times on this software renderer only come in 16.7 ms steps.
   - I did not loosen the limit. I cut the real cost instead: facade textures now use 4x anisotropic filtering, not the maximum.
   - Three runs then gave 1.5x, 1.5x and 1.7x. This is still a container measure, not a phone test.

## Proofs (final full run, after the last change)
| Proof | Result | Detail |
|---|---|---|
| P1, P2, P2b, P2c, P3, P6 (= F4) | passed | plan 69 proofs unchanged; P3 brick+wood cover 21.6%, mesh ids 610/610 |
| F1 | passed | 610/610 building meshes have a wall texture; shopfront on 39, 0 disagree with the json |
| F2 | passed | clicks hit the pinned wood and brick buildings; pane pixels 6.7% and 21.7% of their rectangles; brick rect 46% brick colour, wood rect 63% wood colour |
| F3 | passed | 1 fence mesh, 0.00 m off the pinned oval; 1 fountain, centre 0.00 m off; 80 trees inside the oval and off buildings, 0 on paths, 0 within 5 m of the fountain, 0 within 5 m of the walk line |
| F5 | passed | About text has the facade, park and Washington-statue lines; the old "park not drawn" line is gone |
| F6 | passed | median frame 99.9 ms vs 66.6 ms plain (1.5x, need < 2x) |

## Notes for Stephen
- The ring path runs 3 to 6 m inside the fence (centred 4.5 m), not exactly 4 m as the plan says.
- Screenshots: tools/3d-check/screenshot.png (overview) and tools/3d-check/screenshot-street.png (pinned street view).
- Real-device speed is untested (BrowserStack later if wanted).
