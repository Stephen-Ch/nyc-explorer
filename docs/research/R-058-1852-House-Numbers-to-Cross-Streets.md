# R-058 1852 House Numbers to Cross Streets (launch area)

Date: Nov 1 2026. Builds on R-056 (street numbering) and the plan 19 pilot (number-only stories held).

## Question
Plan 19 held newspaper stories that give only a house number ("No. 31 Irving place"). Can we turn an 1852 number into a block and cross street, cheaply and without guessing?

## Answer (short)
Yes. The Perris fire insurance atlas of 1853-54 prints every house number, and NYPL has free scans of the launch area plates. NYPL's Building Inspector data (1857 numbers with map points, 2,944 in the launch box) finds the block in seconds; the 1853-54 plate confirms the exact lot. Tested on 2 streets: the numbers match.

## Findings
1. **The data exists and is free.** NYPL Space/Time "Building Inspector" file: house numbers and building outlines traced by volunteers from historical atlases, each with a point and a year (CHECKED, downloaded Nov 1, 177,754 records, 70 MB). Link: http://s3.amazonaws.com/spacetime-nypl-org/datasets/building-inspector/building-inspector.objects.ndjson
2. **Launch area coverage: 1857 only for the 1850s.** In the box (9th-23rd St, 3rd-6th Ave): 2,944 numbers dated 1857, plus 170 (1890) and 145 (1895). No 1852-1855 layer here (CHECKED). The 1857 layer most likely comes from Perris 3rd edition (1857-62) (INFERRED from the Columbia atlas guide dates).
3. **The file has numbers but no street names.** Street must be worked out from the point's position on a street line (CHECKED). A simple script does it: points within 28 m of the street line, sorted by distance from the start.
4. **Test, Irving Place 1857 (CHECKED by script):** numbers run in order from 14th St north, odd on the west side, even on the east: 2 near 14th, 30 at 149 m, 35 at 175 m, 86 near 20th St. Today's 16th St crosses Irving Place at 168 m (CHECKED, OpenStreetMap). West side: 21 at 118 m, 35 at 175 m (north of 16th). So "31 Irving place" sat on the west side, most likely between 15th and 16th, near 16th. Confirmed on the 1853 plate (see 8).
5. **1852 vs 1857 numbers look the same on Irving Place.** The 1852 Trow directory uses Irving Place numbers 5 to 89 (43 different numbers, CHECKED by text search); the 1857 atlas runs 2 to 86. Same scale, so no renumbering is visible (INFERRED). "31 Irving pl." is in the 1852 directory (Robertson, CHECKED).
6. **East 14th Street 1857 (CHECKED by script):** numbers start at 3/6 just east of Fifth Ave and climb toward Third Ave, which fits the 1852 directory's "Grinnell Moses H. ... h. 1, E. 14th" being the Fifth Ave corner (INFERRED). 
8. **Second check, 1853-54 atlas plates (CHECKED by eye on NYPL scans, Nov 1):** Perris 1853-54 plates print a house number on every lot.
   - Plate 52 (1853): Irving Place west side, 15th to 16th St, runs 15 to 33. **31 Irving place = west side, second house south of 16th St** (33 is the corner lot). East side same block: 14 to 32. Same as the 1857 data.
   - Plate 65 (1854): East 13th St, University Pl to Broadway: odd 41-55, even 48-58; Broadway east side 13th-14th: 842-860. The 1857 data has exactly the same numbers in the same order.
   - So numbers did not change 1853/54 to 1857 on the streets tested. 1852 to 1853 is one year; the 1852 directory's ranges fit (INFERRED).
9. **Launch area plates (NYPL ids, all public domain in the US):** plate 52 (1853, 4th Ave-3rd Ave-Bowery, 12th-17th) 510d47e0-c7f7; plate 53 (1853, 6th Ave-Broadway/Union Pl, 14th-18th) 510d47e0-c7f8; plate 55 (1853, 4th-2nd Ave, 17th-22nd) 510d47e0-c7fa; plate 56 (1853, 6th Ave-4th Ave, 17th/18th-22nd) 510d47e0-c7fb; plate 65 (1854, University Pl-4th Ave, 9th-14th) 510d47e4-56ae; plate 66 (1854, 6th Ave-University Pl, 9th-14th) 510d47e4-56af. Full image: manifest at https://api-collections.nypl.org/manifests/<id>, then the IIIF image service /full/max/0/default.jpg (about 6000 px wide, numbers readable).
10. **Gaps.** Some stretches have few numbers (East 15th St west of Union Square had almost none in the test). Volunteer readings can be wrong. A Columbia copy of an 1854 building layer (to 42nd St) exists but its download is blocked by a robot check (CHECKED, 403).

## Method for held stories
1. Fast find: list the 1857 numbers along the street line (script, about 1 second per street) to get the block.
2. Confirm on the 1853-54 Perris plate for that block (crop and read the lot number). The plate is the source of record: it is a period item, one year after the story.
3. If plate and 1857 data disagree, the plate wins; note the difference.
4. Map point: the lot itself (`lot`), or `mid-block` if the plate number cannot be read.
5. Grade: the story stays "reported"; the location note says "1852 number placed on Perris 1853/54 plate <n>".
6. Do not use for streets renumbered between 1852 and 1857 (none found yet), or for "Union place"/"Union square" numbers until checked.

## Not done
- Re-finding the held stories: the pilot's held list lived in a cloud workspace that is gone. The number-only windows must be re-pulled from Library of Congress pages (cached sweep is lost).
- Plates 53, 55, 56, 66 not yet opened (ids found, not viewed).

## Files
- `_Projects\NYC-Explorer\planning\atlas-work\perris1857-launch-area-house-numbers.csv` (3,259 rows: number, lon, lat, year, ids).
- Script idea in this doc (step 2); not saved to the repo.

## Sources
- NYC Space/Time data tutorial (Bert Spaan): https://www.github.com/bertspaan/tutorial-historical-addresses
- Columbia, NYC atlases guide (Perris volumes and dates): https://guides.library.columbia.edu/nyc-atlases
- 1854 buildings layer record: https://geodiscovery.uwm.edu/catalog/sde-columbia-cul_nyc_nypl_1854_buildings/metadata
- Trow 1852-53 directory text: https://archive.org/details/1852-new-york-city-city-directory
