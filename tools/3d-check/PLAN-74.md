# Plan 74: realistic house fronts (depth, separate houses, stoops) for the 58 plan-73 houses

Copy of the Claude project doc plans/plan-74-house-fronts-draft4.md (APPROVED by Stephen, Dec 15 2026 4:31pm ET). Reviews: plans/plan-74-reviews.md (1 and 2 FAIL, 3 PASS WITH FIXES). Low risk, no ChatGPT round.
Page: apps/web-mvc/wwwroot/3d/union-square-1854.html. Proofs: tools/3d-check/check.mjs. Build notes: RUN-NOTES-74.md.

## Why (Stephen, Dec 15 3:52pm ET: "none of the facades look at all realistic")
Plan 73 paints windows, doors and cornices flat on one texture, so: no depth; a row reads as one block (same colour, same roofline, windows run on across party walls because the texture is laid out from one world origin, not per house); no stoops or parlour-level front doors.

## Goal
The 58 houses keep plan 73's heights, profiles, labels and cards. Each now:
1. has depth: a real projecting cornice, a real door surround with the door set back in it, and a painted shadow inside each window frame;
2. reads as its own house: its windows start at its own corner, and its brick tone and cornice depth differ from its neighbours';
3. has a stoop up to a parlour-level door (raised-basement houses) or a street-level door (Broadway 862-868).
Everything else on the page stays as it is.

## Scope
- Stoops on the 51 houses with a raised basement and no shop (58 minus No. 8 and 51398833 (A-shop), the Everett House (E), Broadway 862-868 (C)).
- Street-level door surround, no stoop, on the 4 C houses. No door added to the 3 shop fronts.
- Cornice and door only on front walls. Side and rear walls stay as today.
- Cut (later plan if wanted): window sills and heads, a second cornice tier, cornice height changes, iron stoop railings, chimneys, real shutters, new bow-front shapes, cast shadows.
- Look sources: Bornet, Bachmann, Hayward prints. Every size below is a GUESS look unless marked.

## Terms
- Angle: degrees of atan2(z, x) of a direction in page world space (x = toX(lon) east, z = toZ(lat) south), range -180 to 180.
- Street direction, pinned per house from its group: east-south (Fourth Avenue Nos. 2-14) 173.4; east-north (Fourth Avenue Nos. 16-48) -151.0; west (Broadway 1-41, its unnumbered ids and 51399987) 29.1; north (51398835, 837, 839, 841, 833 and the Everett House 51398831) 118.4; south (the 8 East 14th St ids) -61.2; Broadway 862-868 (51398611, 615, 617, 619) -165.0.
- Front zone: every outline edge whose outward normal is within 35 degrees of the house's street direction and which lies within 3.0 m (along that direction) of the house's most street-ward point. No length floor.
- Run: neighbouring front-zone edges along the outline that turn less than 30 degrees, joined into one line. Length = the sum of its edges.
- Window run: a run of 2.0 m or more. Only these carry windows fitted to their length, and the door and stoop.
- Row order: position along the physical row, numbered across the whole of each side.
- Left and right: as seen from the street, looking at the front.

## Design
1. Per-run window layout. Each house mesh gets its own UV generator. On each window run of length L, u runs from 0 at its left end to m x 2.6 at its right end, m = max(1, round(L / 2.6)), k = m x 2.6 / L. Front-zone edges not in a window run get plain wall: u inside 2.30 to 2.90. Walls outside the front zone keep WallUV. Texture repeat stays 1/7.8 by 1/height. Traps: shape space y = -z; ExtrudeGeometry may reverse the contour, so match a quad to an edge by its two bottom points in either order (1e-6); 51406905 has a repeated vertex (skip zero-length edges).
2. Separate houses. Each house gets its own material: a clone sharing its profile's texture and keeping its name, with a colour multiplier from 5 pinned tints by row order mod 5: (1.00, 1.00, 1.00), (0.94, 0.92, 0.90), (0.88, 0.86, 0.85), (1.00, 0.95, 0.90), (0.92, 0.95, 0.97). Cornice projection 0.5, 0.6 or 0.7 m by row order mod 3. Row order and door end pinned per house in front74.csv.
3. Depth, all in ONE mesh "house-details" built by hand (position, normal, colour). Full view only. Not in the buildings group. The page lists each part (house id, kind: stoop, door or cornice, vertex range) on window.__scene3d; the checks measure the shapes.
   - Cornice: one block along each front-zone edge, from 0.3 m below the wall top to the wall top, projecting 0.5 to 0.7 m, cornice colour.
   - Door surround 2.0 m wide, 3.0 m tall, projecting 0.25 m, stone colour, with a door panel 1.1 by 2.4 m set 0.15 m back inside it, centred on a window centre.
   - Stoop: solid steps 1.8 m wide along the door edge's outward normal: 8 risers of 0.1875 m to 1.5 m, 7 treads of 0.3 m, a 1.2 m landing against the front: 3.3 m deep. Brownstone colour.
4. Door place. One window run: first or last window by the pinned door end (alternating along each row, so doors pair up). Several window runs (bay fronts): the window centre nearest the middle of the longest window run that is not the most street-ward one; tie, the left one. Door window pinned per house in front74.csv. C houses: the middle window, u = 3.9. Everett House pinned at the east end of the north row.
5. Texture, houseTexture only: inside every window frame, a dark reveal (#151515) on the top 0.12 m and left 0.10 m of the pane.
6. About: "3 shuttered windows per 7.8 m of wall" becomes "about 3 shuttered windows per 7.8 m of wall"; added: "Stoops, doors and cornices follow the general look of the Bornet, Bachmann and Hayward prints; their sizes and positions, and each house's tint, are guesses." Cards unchanged.

## Proofs
- D1 fronts: (a) the front-zone edges and window runs the page used equal the pinned lists. (b) Not from the csv: from the middle of each front zone, along the street direction, the nearest other outline is at least 10 m away.
- D2 whole windows: per window run, from the mesh uv and position: u 0 at the left end and m x 2.6 at the right end (0.05 m), continuous, m pinned, k 0.65 to 1.34; other front-zone edges u in 2.30 to 2.90.
- D3 separate houses: consecutive houses differ in tint and cornice projection; at least 5 tints in use.
- D4 stoops and doors: exactly 51 stoop shapes and 55 door shapes, one per pinned house. Stoop: lowest point 0, landing top 1.5 m (0.05), landing back edge within 0.1 m of its door's edge; 20 footprint points outside every outline. Door: u at its centre within 0.05 m of a window centre (j = 1 on C houses); bottom at 1.5 m (stoop) or 0 (C).
- D5 cornice: every front-zone edge has a cornice block projecting its pinned 0.5, 0.6 or 0.7 m.
- All 19 earlier proofs still pass (T1, H4 with the About sentence updated, F6 under 2x, P6).

## Steps
0. a. front74.mjs, front74.csv, front74.png; reviewer checks the picture. b. Throwaway cost probe; F6 three times; median 1.90 or more: stop and ask Stephen.
1. Red: D1-D5 and the About wording in check.mjs; on the plan-73 page D1-D5 and H4 fail, the other 18 pass.
2. Green: Design 1-6; all proofs pass; full check 5 times.
3. Fresh-agent code review; fold. Draft PR on feat/3d-house-fronts. Republish artifact XTcTfCBTd72YeKr1bbhKKw. shot74-*.png for Stephen's look.
