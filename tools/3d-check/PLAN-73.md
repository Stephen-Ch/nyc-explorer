# Plan 73: heights and fronts for the houses facing Union Square (3D sample, 1854)

Copy of the approved plan (claude.ai Project "NYC Explorer", plans/plan-73-house-heights-draft6.md; reviews plans/plan-73-reviews.md). Build notes: RUN-NOTES-73.md.

Status: APPROVED by Stephen, Dec 15 2026 3:10pm ET. Draft 6. Reviews 1-4 FAIL, review 5 PASS WITH FIXES (all folded; review 5 scan rerun: all 9 unlisted outlines named by id). Low risk, no ChatGPT round. Reviews: plans/plan-73-reviews.md.
Evidence: research/R-3d-union-square-buildings-1849-1857.md (rounds 1-8). Page: apps/web-mvc/wwwroot/3d/union-square-1854.html on main 29fac05.
Risk: low (one static page and its test script; no database, no production data, no scheduled job). No ChatGPT round.

## Goal
Every house facing the square, on all four sides, plus Broadway 862-868, gets the best reading of the research for its height and front, instead of today's guess by material. Each card says how sure it is and names the sources. Everything else stays exactly as it is.

## Rule (Stephen, Dec 15 2:49pm ET: leaving the west side and Broadway at the old guess is unacceptable)
Every listed house gets the best reading. Each card shows one of three labels plus a source line:
- **Two sources**: two independent sources about this house itself.
- **Best reading**: sources for the row or neighbours, or sources that disagree; the card names them.
- **One source**: only one source; the card names it.
Row prints (Bachmann, Bornet) count as row evidence, never as "Two sources" for a single house. One author or one ad run in two papers counts once. Pinned guesses (labelled in About): storey 3.5 m, basement 1.5 m, attic 2.0 m.

## Profiles
- A: 4 storeys over a basement, 15.5 m. A-shop: same height, atlas "with stores under": shopfront 3.4 m plus a plain sign band to 5.0 m, then 3 storeys of windows.
- B: 3 storeys + attic over a basement, 14.0 m.
- B0: 3 storeys over a basement, no attic, 12.0 m.
- C: 4 storeys, no basement, 14.0 m (no-basement is a guess, said on the card).
- E: Everett House, 5 storeys, no basement, 17.5 m, cream, today's shopfront on the ground floor.
All: 3 windows per 7.8 m (25 ft) of wall with shutters (Bachmann, Bornet). Basement band stone-coloured with small windows and a 1.2 m by 1.5 m basement door per 7.8 m (GUESS). Attic band with 3 small square windows per 7.8 m. Wall colour brick as today, except 51398833 and No. 41 brownstone and the Everett House cream. Texture repeats by metres, so windows do not line up with party walls (GUESS look).

## The 58 houses (ids CHECKED in the outlines)
East side, atlas Fourth Avenue (blocks from positions: 2-18 = 14th-15th, 20-34 = 15th-16th, 36-48 = 16th-17th):
| No. | id | Profile | Label and sources |
|---|---|---|---|
| 2 | 51402641 | A | Best reading: row prints; ads for 6, 8, 12 |
| 4 | 51402639 | A | Best reading: later atlas 4 storeys; row prints |
| 6 | 51402637 | A | Two sources: Courier 1855 auction (4 storeys, store under); later atlas 4. Card: brick or brownstone disputed (Courier 1854); the store is not drawn |
| 8 | 51402635 | A-shop | Best reading: Courier 1847 (4 storeys, marble basement); row prints. Brick: NYT and Courier 1861. (Later atlas lot no longer a home, so it is not counted) |
| 10 | 51402633 | A | Best reading: Courier 1851 ad for a house "4 doors above 14th" (4 storeys, basement and attic; attic not drawn); row prints |
| 12 | 51402631 | A | Best reading: one ad (Courier 1855, Express 1856-57 reprint); row prints |
| 14, 16 | 51402629, 51402625 | B | Best reading: Courier Dec 8 1851 sheriff's sale (3 storeys + attic, bow fronts not drawn); row prints show 4 |
| 18 | 51402623 | B | Best reading: same sale (SE corner of 15th); row prints show 4 |
| 20, 22, 26, 28, 30, 34 | 51402607, 605, 601, 599, 597, 593 | A | Best reading: row prints |
| 24 | 51402603 | A | Two sources: Ruggles house 1839 (Wikipedia); later atlas 4 |
| 32 | 51402595 | A | Two sources: Tighe house (NYT 1888 via Daytonian, brick); later atlas 4 |
| 36, 38, 42, 46 | 51402581, 579, 575, 569 | B | Best reading: ads for 40, 44, 48 say 3 storeys; later atlas (36-42) and prints show 4 |
| 40 | 51402577 | B | Best reading: Courier 1858 (3 storeys + attic, basement); later atlas 4 |
| 44 | 51402571 | B | Best reading: Courier 1847 (3 storeys); later atlas higher |
| 48 | 51402567 | B | Best reading: Courier 1847-48 (3 storeys, OCR text only); row prints show 4 |
West side, atlas Broadway:
| No. | id | Profile | Label and sources |
|---|---|---|---|
| 1, 19, 23, 31, 33, 37, 39 | 51400015, 51399985, 991, 971, 969, 961, 959 | B | Best reading: No. 3 ad and No. 35 say 3 + attic; prints and later atlas No. 27 say 4 |
| 41 | 51399957 | B, brownstone | Best reading for height (as the row). Front: One source, Courier 1851 ("new free stone house"), said on the card |
| 3 | 51400013 | B | Best reading: NYT 1862 ad (3 storeys, high basement, attics) |
| 35 | 51399965 | B | Best reading: Daytonian (3½ over English basement); later atlas 4 |
| no number (likely 25, 27, 29) | 51399993, 51399995, 51399997 | B | Best reading: as the row; card also names the later atlas showing No. 27 at 4 storeys. Card: number not in atlas |
| no number, 15th St corner | 51399987 | B0 | One source: Smillie 1849 (lower corner house) |
| 5, 7 Spingler Institute | 51400007, 51400005 | A | Two sources for height: Smillie, Bornet. Attic in one print, not drawn |
North side, East 17th St (west to east) and the Everett House:
| id | Profile | Label and sources |
|---|---|---|
| 51398835, 51398837, 51398839 | B | One source: Smillie 1849 shows a mix of 3 and 4 storeys on this side |
| 51398841 | A | One source: Hayward 1856 (brick, 4 over basement) |
| 51398833 | A-shop, brownstone | Two sources: Hayward 1856; LoC stereograph c. 1860 (Moffat house, brownstone, 4 over basement). Card: atlas says stores under |
| 51398831 Everett House | E | Two sources: Hayward 1856; Clapp & Joslin ad 1856. Cream value a guess |
South side of 14th St, facing the park (atlas East 14th Street; review 4 found this row 19.5 to 39 m from the oval):
| No. | id | Profile | Label and sources |
|---|---|---|---|
| 32, 36, 38, 42, 46, 48, 50, 52 | 51406905, 51416441, 51406901, 51406903, 51406917, 51416417, 51416421, 51416423 | A | Best reading: row prints (Bachmann, Bornet: uniform terrace, 4 storeys over a basement) |
Broadway north of 17th:
| No. | id | Profile | Label and sources |
|---|---|---|---|
| 862, 864, 866 | 51398611, 615, 617 | C | Best reading: Daytonian (4 storeys); Wikipedia ("three- and four-story") |
| 868 | 51398619 | C | One source: Daytonian |
Not changed (old guess kept; the card says no source found yet): Church of the Puritans (51400003; its towers need their own plan); Broadway 860 (51398609, pinned card in P2); Union Place Hotel (51422645, no print matched yet); Broadway 854-858 and 857 (51398639) (no source yet); Fourth Avenue 51398827 north of 17th (with stores, no source yet); Broadway 858, 856, 854 (51416429, 51416431, 51416435, no source yet); 51398625 at Broadway and 17th (atlas material and use "unknown"); East 15th St No. 37 (51402997, side street, no source); all wood rear buildings; everything else. Stoops and parlour-level doors are not drawn on any house (left to Stephen's look and a later plan).
Build note (RUN-NOTES-73.md): the build-time scan also named 51399989 (rear Broadway workshop), 51400567 (East 15th St No. 24) and 51423573 (Broadway 845, south of 14th St); old guess kept.

## Steps
1. Tests first (red), cloud clone of main: add H2, H3, H4, T1 to tools/3d-check/check.mjs with the 58 ids, heights, labels, card wording and material names pinned in check.mjs itself (written from this plan, not read from the page). Run on main; they must fail.
2. Page: material names pinned as wall:house-<profile>:<plain|shop>, with -brown or -cream added to the profile for those colours (for example wall:house-A:plain, wall:house-A:shop, wall:house-A-brown:shop, wall:house-B-brown:plain, wall:house-E-cream:shop), so F1's ":shop" ending still holds. A HOUSES constant in the page (P6 allows no new file and no "http"), keyed by id: number, profile, wall colour, label, source line. Heights from it in full and plain views; one front-drawing function with flags (basement, storeys, attic, shop, colour); card Height line from it; About: rewrite both the "Heights are estimated" and the "Facades ... chosen by the atlas's material" sentences to say which houses are by source and which by material, with the guessed sizes 3.5, 1.5 and 2.0 m, keeping the words "not drawings of the real buildings" (F5). The new About sentences are pinned in check.mjs. All proofs green; F6 run five times.
3. Fresh-agent code review; fold. Draft PR on feat/3d-house-heights. Republish the private artifact from the branch. Stephen: 10-minute look, then merge.

## Proofs
- H2 heights: each of the 58 mesh tops = its pinned height within 0.05 m, full and plain views; every other building = old rule as the page groups materials ("brick" and "brick or stone" 10.5 m; wood, unknown and none 7 m).
- H3 coverage: HOUSES ids equal check.mjs's own list exactly: non-wood outline of each even Fourth Avenue number 2-48; non-wood Broadway 1, 3, 5, 7, 19, 23, 31, 33, 35, 37, 39, 41, 862, 864, 866, 868; plus the 10 pinned ids (51399987, 993, 995, 997, 51398831, 833, 835, 837, 839, 841) and the 8 East 14th Street ids above. 58 total. Could still miss a house no one listed: review 4's line-of-sight scan (r4/scan.py, its list updated to the 58 ids, 60 m cut-off kept) is rerun once at build; every hit must be listed or named under "Not changed" by id.
- H4 card: each of the 58 cards shows its full pinned source line word for word (so notes like "attic not drawn", "number not in atlas", "no-basement is a guess", "cream value a guess" are checked), its pinned label word-for-word, its pinned height sentence word-for-word (one per profile, for example "4 storeys over a raised basement, about 15.5 m") and its first source name; an unlisted card keeps today's wording.
- T1 fronts, full view (the plain view has no textures): (a) each of the 58 meshes uses its pinned material name, and its texture repeat is (1/7.8, 1/height); (b) for each material, read mesh.material[1].map.image: canvas height = round(height x 256/7.8) pixels; windows are placed so none crosses the texture's left or right edge; pane and band colours and a tolerance of 12 per channel are pinned; along a pinned sample row (metres above ground, one per profile, in a window storey above any shop band), a window = one group of pane-colour pixels, groups split by at least 0.3 m of other colour: exactly 3 groups per 7.8 m; Bands (basement, attic, shop) and shutters are left to Stephen's look (band pixel checks cut after review 5). The cornice is drawn over the top 0.3 m of the attic band.
- All 15 existing proofs still pass. F1 against the shop fronts on No. 8, 51398833 and the Everett House (the only listed buildings with stores). F2's buildings are not listed.
- Stephen's look (replaces the old on-screen window count): three screenshots, east row from the park, west row, north side with the Everett House, beside the Bornet, Bachmann and Hayward prints.

## Fact-check
- 51399993-97 as Nos. 25-29 is INFERRED from position between 23 and 31; the card says the number is not in the atlas.
- 51398833 is "with stores under" in the 1854 atlas but Hayward 1856 shows a house with a high stoop; the Moffat brownstone may postdate the atlas. Medium risk.
- North side B and A choices rest on one print each.
- "Four story" in the ads may or may not count the basement.
- Basement 1.5 m, attic 2.0 m and storey 3.5 m are guesses.
