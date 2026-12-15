# Plan 70 (draft 2): facades and the 1854 park for the Union Square 3D sample

Dec 15 2026. Status: APPROVED Dec 15 2026 (9:55am ET), Stephen: "yes". Review 1 PASS WITH FIXES (0 blockers, 3 majors, 5 minors), all folded.
Asked by Stephen Dec 15 ("fastest route to adding facades", "yes. and can we add the park fixtures?").
Marks: CHECKED, INFERRED, GUESS.
Builds on plan 69 (merged as PR #40). Same page and the same rules: one HTML file, no other hosts, textContent only, and everything illustrative labelled.

## Goal
1. Walls look like 1850s buildings, not flat blocks. Each gets a brick, wood or plaster pattern, a row of windows per storey and a ground floor with doors, or a shopfront where the atlas says "with stores under". All of it is drawn by code from atlas fields only. It is not a picture of any real building.
2. Union Square park as it stood in 1854: oval, iron picket fence, central fountain, paths and trees. Positions and sizes are estimated and labelled as estimates.

## What exists (CHECKED Dec 15 unless marked)
- Page: apps/web-mvc/wwwroot/3d/union-square-1854.html on main. Check: tools/3d-check/check.mjs (P1, P2, P2b, P2c, P3, P6). Private copy: https://claude.ai/artifact/XTcTfCBTd72YeKr1bbhKKw.
- Atlas fields per building:
  - materials: brick or stone 361, wood or framed 167, brick 64, none 17, unknown 1.
  - stores: "with stores under" 39 (review 1 confirmed the 39).
  - Heights are fixed by material: 3 or 2 storeys at 3.5 m.
- Wall UVs (CHECKED, review 1, three 0.170 source): ExtrudeGeometry's default side-wall u is the shape's x or y, whichever changes more along the wall, and v is 1 - z. On this grid (walls at about 25 to 29 degrees) windows would stretch about 14% and break at corners. So the page passes its own UVGenerator (u = distance along the wall in metres, v = height in metres), about 10 lines.
- ExtrudeGeometry has 2 groups only, caps and sides (CHECKED, review 1). So each building stays one mesh, and the ground floor is part of one full-height wall texture.
- Park, from the NYC Parks history page (https://www.nycgovparks.org/parks/union-square-park/history, read Dec 15):
  - The park opened July 19 1839. Its design "emphasized the parks oval shape (enclosed by an iron picket fence)".
  - Paths ran "among lushly planted grounds".
  - "a large central fountain, which was installed for the opening of the Croton Aqueduct in 1842".
  - The fence was removed in 1872. The George Washington statue dates from 1856.
- So in 1854 the park had an oval, an iron picket fence, a central fountain, paths and trees. There was no Washington statue (1856), no Lincoln (1870) and no Lafayette (1876).
- Pinned oval (review 1 fit on the real outlines with shapely; script review70/geo.py), in the plan 69 frame (x east, z south):
  - centre x = 10 m, z = -40 m; semi-axes 55 m across and 114 m along; long axis 25 degrees east of north;
  - inset 18 m (GUESS street width) from the facing building rows; the nearest building is 18.6 m from the fence;
  - the walk start is inside, 69 m from the centre.
- No park outline, fountain size, path layout or tree positions exist in the data. All of those sizes are GUESS.

## Design
### Facades
- 6 canvas textures, made by code at load (no image files, no requests): {brick, wood, plaster for unknown} x {plain ground floor, shopfront}.
- Each texture covers the full wall height for its material (3 storeys for brick, 2 for wood and plaster) and one 6 m stretch of wall. It repeats along the wall only.
  - Upper storeys: two window bays per 6 m, dark pane, light frame, sill.
  - Plain ground floor: one door bay and one window bay per 6 m (GUESS rowhouse rhythm).
  - Shopfront ground floor: full-width dark glass with a blank sign band. No invented names.
- Roofs keep plan 69's flat colours, which P3 depends on.
- About panel: the old line "streets and the park are not drawn" is replaced. New line: "Facades are generic patterns chosen by the atlas's material and 'with stores under' fields. They are not drawings of the real buildings."

### Park (pinned oval above)
- Fence: one thin ribbon around the oval, 1.5 m tall (GUESS), with a picket texture (dark iron uprights, transparent gaps). No gates (none are in the source).
- Fountain: a round basin 30 m across (GUESS) at the oval centre, a low stone rim and a water surface. No jet (not in the source).
- Paths: a ring path 4 m inside the fence and 4 straight paths to the fountain along the oval's axes (layout GUESS). Path colour must differ from both roof colours by more than 30 on at least one channel, so it can't count as building pixels in P3.
- Trees: 80 simple trees (trunk and round crown, one InstancedMesh), at fixed-seed random spots on the grass. None may be on a path, within 5 m of the fountain, or within 5 m of the 100 m walk line north of the start.
- Grass: green inside the oval. The 10 m grid stays outside it.
- No collision (same as buildings). No click card for park parts.
- About panel: "Park: oval, iron picket fence, paths, trees and the 1842 Croton fountain, from NYC Parks' history of Union Square. Sizes, positions and the path and tree layout are estimates. The Washington statue (1856) is not shown because it came after 1854."

## Proof first
**F1. Every building has a facade.** check.mjs counts building meshes whose wall material has a texture map: all 610 must. Each of the 39 "with stores under" ids, and only those, uses a shopfront material; the check reads material ids and compares them with the json itself. This could pass with blank textures, which F2 covers.

**F2. Facades show windows on the right building.**
- check.mjs opens a pinned street view, ?cam=<x>,<z>,<heading>. Step 1 picks one brick building and one wood building in clear view and writes the ids and camera into this plan.
- For each of the two buildings, the check takes a 20 px patch at the projected centre of the building's facing wall. It raycasts through that patch and requires the pinned id; if the ray hits a neighbour, F2 fails.
- Inside that building's screen rectangle, window-pane pixels must cover at least 3%.
- Wall-colour pixels must match that building's material. The pane and wall colours are measured on screen in step 1 and pinned in this plan, not taken from the textures.
- This could pass with dark shadows counted as panes. The raycast limits counting to the building's own rectangle, and the two buildings' wall colours must differ.

**F3. The park is there and in the open.** check.mjs counts park parts tagged userData.park: the fence ribbon, one fountain and at least 60 tree instances. Using the plan's pinned oval and the pinned formula (not anything the page reports), the check requires:
- every fence vertex on the ellipse within 0.5 m;
- every tree instance and the whole fountain basin inside the ellipse and outside every building outline (its own point-in-polygon on the json);
- the fountain centre within 1 m of the pinned oval centre;
- no tree within 5 m of the walk line.

**F4. Nothing from plan 69 broke.** P1, P2, P2b, P2c, P3 and P6 all still pass. Building meshes stay at 610, one per id, and park parts are not tagged as buildings.

**F5. Honest labels.** The About text must contain "not drawings of the real buildings", "Sizes, positions" and "Washington statue (1856) is not shown", and must no longer contain "the park are not drawn".

**F6. Still runs.** At the walk start on the container's software graphics, the median frame time with facades and park is under 2x the median with ?plain=1 (facades and park off), measured in the same run. Limit: this is not a phone test. A BrowserStack check comes later if Stephen wants it.

## Steps (one session)
1. Branch feat/3d-facades-park from main. Pick and pin the F2 ids, camera and on-screen colours.
2. Red: add F1, F2, F3, F5 and F6 to check.mjs. Run it, confirm they fail, commit.
3. Build facades (UVGenerator first), then the park, until every proof passes. Commit.
4. A fresh internal reviewer reads the diff and screenshots. One fix round, then rerun every proof and make new screenshots (overview and street).
5. Push, open a draft PR to main, and republish the private artifact with the new page.

Budget: one build attempt, one fix round, about 2 hours.

## Files
- Changed: apps/web-mvc/wwwroot/3d/union-square-1854.html, tools/3d-check/check.mjs, tools/3d-check/screenshot.png.
- New: tools/3d-check/screenshot-street.png, tools/3d-check/PLAN-70.md (this plan), tools/3d-check/RUN-NOTES-70.md.
- Not touched: Program.cs, tests/, the database, the tracker, scheduled tasks, other hosts.

## Out
Facades or photos of specific buildings, worship-building windows, gates, the fountain jet, park click cards, street paving, lamps, people, the Washington statue, collision, touch, other eras.

## Way back
Close the PR. The artifact can be republished from main's page.

## Risk
Low: one static page and its check, on its own branch. No production, scheduled task or data change. ChatGPT review not needed (skill rule 5).

## Changes from review 1 (PASS WITH FIXES)
- M1: wall UVs were wrongly called metres. Fixed with the page's own UVGenerator; the fact is now stated correctly.
- M2: one mesh per building; full-height textures per material x ground variant (6). Door rhythm stated.
- M3: oval pinned in the plan; F3 checks against the pinned values, never the page's.
- m4: trees kept 5 m off the walk line.
- m5: F2 now raycasts for the pinned id, counts only in the building's rectangle and uses colours measured on screen.
- m6: picket ribbon, not post-and-rail; gates and jet cut; F5 requires the old "park not drawn" line to be gone.
- m7: path colour kept away from both roof colours.
- m8: cut worship texture, park card, gates.

## Fact-check
- CHECKED: park facts quoted from NYC Parks (read Dec 15); atlas counts; wall-UV behaviour and the two-group limit (review 1, three 0.170 source); oval fit and clearances (review 1, shapely on the real json).
- INFERRED: Lincoln 1870 and Lafayette 1876 come from project notes (plan 36 hooks), not rechecked today. Neither is drawn.
- GUESS: street inset, fence height, fountain size, path layout, tree count and spots, door rhythm, the 2x frame-time limit.

## Step 1 pins (written during the build, Dec 15)
- F2 camera: ?cam=35,107.5,192.5 (x 35 m, z 107.5 m, facing 192.5 degrees clockwise from north). Wood building 51424327 (60 East 14th Street), brick building 51423569 (East 14th Street).
- On-screen colours in that view, measured from the first full render: pane [18, 23, 27] (tolerance 15, so shaded doors don't count), brick wall [95, 48, 32], wood wall [118, 98, 66] (tolerance 30).
- The colours could only be measured after the facades existed, so they were pinned in the build step, not before the red commit. See RUN-NOTES-70.md.
- Ring path: built 3 to 6 m inside the fence (centred 4.5 m), not exactly 4 m.
