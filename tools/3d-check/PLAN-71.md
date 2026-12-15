# Plan 71: make the 1854 park match the 1849-1855 sources

Status: APPROVED by Stephen, Dec 15 2026 10:53 ET. Hostile review 1 FAIL (folded), review 2 PASS WITH FIXES (folded, script rerun).
Full plan with review history: claude.ai Project "NYC Explorer", plans/plan-71-park-accuracy-draft3.md.
Evidence: research/R-3d-union-square-park-1849-1855.md (same Project).

## Goal
Change only the park, where the sources agree: gates with two posts each (walks run out to them); a tall jet in the existing basin and an open round space around it; trees in rows along the walks, inside the fence and along the sidewalk (replacing plan 70's 80 random trees); About text naming the new sources. All sizes are estimates and labelled.

## Pinned design (GUESS sizes)
- Walks run out to the fence (vb = b, ub = a).
- Gates: 4 at the axis ends; 4 m gap in the fence; 2 posts 0.6 m square, 2.2 m tall; tag park: 'gatePost'.
- Jet: tapered column at the basin centre, 12 m tall, 2 m base; tag park: 'jet'.
- Open space: path-coloured ring from the basin edge (15 m) to 25 m, so it never covers the water; tag park: 'openSpace'. (Build change: the plan said a disc under the basin; a disc drew over the water.)
- Tree rows (crowns): ovalPoint(t, inset) points every 8 m of arc on the inset ellipse, first 4 m past each axis end; ring row inset 9, sidewalk row inset -3; walk rows 3 m either side of each walk, every 8 m from 26 m out to 13 m (long axis) or 17 m (short axis) short of the axis end. Dropped: within 6 m of a gate, within 5 m of the walk line, on a walk or the ring band, on the open space, inside a building.

## Proofs
- K1: no fence triangle edge within 1.5 m (horizontal) of a gate centre; 8 gate posts, 2 within 3 m of each gate, each >= 2 m tall; a walk edge within 0.5 m of each gate centre.
- K2: one jet, centre within 1 m of the oval centre, top >= 10 m. Added in the build: exactly one open-space mesh, at least 32 triangles, outer radius 25 m (the first version was invisible and no proof caught it).
- K3: every crown within 0.5 m of a pinned row point; trunks = crowns, each trunk under a crown; >= 150 crowns, >= 40 sidewalk; none near gates, walk line, walks, ring band, open space or buildings; no two crowns closer than 6 m except pairs facing across a walk.
- K4: F3's "trees inside the oval" now allows sidewalk-row points; other F3 rules unchanged.
- K5: About has "Bachmann", "Smillie", "National Park Service", "NYC Parks", "1842 Croton", "Sizes, positions, counts", "Washington statue (1856) is not shown".
- K6: screenshot-park.png from ?cam=-38.2,63.3,25 for Stephen (no pixel test).
- K7: every earlier proof still passes; F6 under 2x.

## Out
House heights, gas lamps, basin size, walk angles, the flat north end, ball tops, gate leaves, raised camera, animation, people.
