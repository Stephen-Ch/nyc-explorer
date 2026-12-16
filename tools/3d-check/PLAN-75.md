# Plan 75: the Church of the Puritans, shaped from its photo and the Smillie print

Copy of plans/plan-75-landmarks-draft9.md in the NYC Explorer project (approved by Stephen Dec 15 2026 7:20pm ET). Review history is kept in the project (plans/plan-75-reviews.md).
Builds on plan 74 (merged). Page: apps/web-mvc/wwwroot/3d/union-square-1854.html. Proofs: tools/3d-check/check.mjs. Risk: low.

## Goal
The church (outline 51400003, Union Place at 15th St) gets its shape: a south tower (next to Spingler) with a curved spire, a taller flat-topped north tower with corner pinnacles, a centre gable with a rose window over a round-arched door, a nave behind; light stone. Heights are estimates and say so. Nothing else on the page changes.
Moved to plan 75b: Spingler (Smillie's storey count, 14.0 m, with its own profile for the arcaded attic and balustrade; 9 bays, doors at bays 3 and 7, lettering, arcade, balustrade). Cut: Everett House, the house across 15th St, photo textures.

## Sources (two-source rule)
| Detail | Independent sources | Status |
|---|---|---|
| Two front towers, centre gable, rose window, round-arched centre door, light stone | Smillie engraving (spingler-smillie-engraving.jpg, 1400 px); Dennis photo G91F200_029F (1858-65). 5239779, 5239780, 53885 are the Smillie composition: not counted | CHECKED (2) |
| South tower carries a curved spire; north tower flat-topped with corner pinnacles, the taller body | Smillie; photo | CHECKED (2) (review 3) |
| Proportions (height to height) | photo and Smillie agree within about 6 percent (review 3) | CHECKED (2) |
| Absolute heights in metres | step 0a; no written figure found yet | GUESS, card says "estimated" |
| Door shape, stone colour | Smillie (photo front behind ivy) | one source, labelled |

## Proofs (written first)
- L1 shape (full view). The church is ONE mesh in the buildings group, never userData.house. Every piece is the json outline clipped by straight cut lines (half-plane clipping; a ring vertex lying exactly on a cut line enters a piece only as a crossing point, never twice):
  - every cut is defined by ring vertices in the page's own coordinates (toX, toZ), never by an angle or a frame-dependent number: the back cut is parallel to ring edge 28-29 and 7.0 m behind vertex 25 (behind = toward the outline's rear edge, ring edge 0-1): square towers as in both images;
  - the strip is split by two cross lines square to edge 28-29 through ring vertex 21 (the south buttress's front outer corner) and ring vertex 23 (the gable's recessed front corner); use exactly 21 and 23, not 22 or 24, so each tower keeps its own buttress and the gable block is a clean 7.0 x 5.6 m rectangle: south tower, centre gable block, north tower;
  - the north tower keeps the atlas's 1.05 m step at its back corner on the 15th St side (7.0 m deep, 55.6 m2); kept (Stephen's decision below; the images do not show that side);
  - nave = outline behind the cut line.
  Cut lines pinned in landmarks75.csv. Pieces (nave, nave roof, south tower, north tower, gable block, gable roof, spire, 4 pinnacles) are listed with vertex ranges on window.__scene3d; the ranges cover every vertex and the material groups cover every triangle. The check rebuilds each footprint from the json and the pinned cuts and compares within 0.05 m, AND checks each piece is a simple polygon with no zero-length edge and no turn sharper than 150 degrees and that the piece areas add up to the outline's area within 0.1 m2, the outline area computed in check.mjs from the json with the page's own toX and toZ (review 6: 1029.18 m2 that way). The check also asserts the back cut is within 1 degree of edge 28-29's direction and 7.0 m (within 0.05) behind vertex 25, so a mirrored cut fails. Spire apex over the south tower; 4 pinnacles at the north tower top's 4 pinned corner vertices; each piece's top equals its pinned height within 0.1 m. No finial: H2's top is the spire apex. Shared cut walls are back to back; building materials are single-sided, so they do not show.
- L2 front. The gable's street face (the gable piece's own front edge, from where the cut through 21 meets the front to vertex 23, pinned) uses its own third material slot with a clamped, non-repeating texture (slot [1] stays the stone wall that F1 reads). The check maps the pinned rose-window and door centres through that face's uv and position attributes, applying the texture's repeat and offset (u = distance along that front edge / its length, v = height / gable peak height, ClampToEdge), and confirms they land on that face at their pinned heights and read dark; the wall slot's texture has no rose window (sampled over one full repeat).
- L3 copy check (not a shape proof): the page's heights equal landmarks75.csv. The shape check is the two-source table plus Stephen's look at landmarks75.png and shots75.
- Pins that change (nothing else; step 1 writes the exact lines; the reviewer confirms nothing weakens): H2 church top in the full view = pinned spire apex (no finial); ?plain keeps today's 10.5 m two-slot prism and never builds the merged mesh; P2 card for 51400003 keeps "Height: estimated" and adds the pinned sentence "Shape from the 1849 Smillie print and an 1858-65 photo; heights estimated"; H4 About gains that sentence; ?focus camera raised above the spire apex for the church only (others stay at 40 m); centre click still opens the church card (any piece is the same mesh). P3's overview colour count may shift (about 1,000 m2 of roof turns stone colour): rerun and repin only if it fails, stated in red.
- F6 under 2x plain (the full check's 5 runs measure the cost; no separate probe). P6 one page, no new file, no "http".
- Stephen's look: shots75 west view beside Smillie and the photo. Known until plan 75b: Spingler stands 1.5 m (about 11 percent) too tall next to the church compared with Smillie.

## Steps
0. Read-only (cloud):
   a. Search for a written height: the two LPC reports on the church (LP-1624, LP-2259) and period guidebooks on the project shelf, for the tower or spire in feet. If found, it anchors the scale.
   b. If none, the anchor is Spingler in the Smillie engraving (spingler-smillie-engraving.jpg), whose front is on the church's street line (review 5): its bracketed cornice above the attic frieze (not the balustrade) = 14.0 m (Smillie's storey count: raised basement 1.5 + 3 x 3.5 + attic 2.0, with the page's guess storey sizes; NOT the page's current Spingler, which is 15.5 m until plan 75b); ground = the sidewalk line at the church base. Because the print's scale shrinks along the street (about 12 percent across Spingler), extend the cornice line and the ground line along the front to each church vertical and scale each height on its own vertical. Pixel points pinned in landmarks75.csv. Smillie values are the ones used.
   c. Second reading from the photo (left half of G91F200_029F): ratios of each piece to the gable peak, on the church's front corners. The photo cannot give scale (it shows Spingler after it was raised). If photo and Smillie ratios differ by more than 15 percent on any piece, stop and show Stephen.
   c2. Also pinned in the csv from the two images: each roof as a rectangle (limits along and across edge 28-29) with gable ends, allowed to overhang the buttress jogs: gable roof over the gable block, ridge square to the front, eave and peak heights; nave roof, ridge square to the front, eave and ridge heights, front end against the gable block, back end at the outline's rear; north tower top corner vertices; spire cross-section (square or octagonal, as the images show), base size, and curve points.
   d. Write tools/3d-check/landmarks75.csv (ring indexes, depth, heights, ratios, rose window and door positions, the anchor used) and landmarks75.png (photo half and Smillie beside the planned silhouette). Stephen looks at it before red.
1. Red: add L1-L3 and the changed pins; run on today's page: L1-L3 and the changed pins fail, every other proof passes.
2. Green: church built from half-plane-clipped outline pieces, hand-merged (non-indexed pieces, groups offset; no helper file); its own roof material so the spire is lit; third slot for the gable face. Full check 5 times.
3. Fresh-agent code review; fold. shots75.mjs. Draft PR; republish the private artifact; Stephen's look; he merges.

## Decision (Stephen, Dec 15 7:17pm ET)
Keep the atlas's 1.05 m step at the north tower's back corner on the 15th St side. Neither image shows that side (both look from the square), so the atlas is the only source for it.

## Fact-check
- Proportions agree within about 6 percent between photo and Smillie (review 3's rough ratios); the absolute scale may be off by about 20 percent unless a written height turns up.
- Tower depth 7.0 m follows the two images; the atlas draws a 1.05 m step on the north tower's 15th St side, kept (not visible in either image). INFERRED.
- The photo shows Spingler taller than Smillie does, so the photo gives ratios only, never scale.
- Absolute heights rest on Smillie's Spingler at 14.0 m (storey count times the page's guess storey sizes). Plan 75b should bring the page's Spingler down to that same 14.0 m, so no church rescale is expected; only a change to the guess storey sizes would need one.
- The photo's date is a cataloguer's guess; the church (1846-47) is assumed unchanged by then.
- Ring indexes are read from today's json; if the json changes, the pins must be redone.

## Build notes
See RUN-NOTES-75.md (H2's church top is the highest point, 27.04 m: the measured north tower pinnacles stand above the spire apex).
