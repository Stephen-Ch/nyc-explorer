# R-055 Period book shelf

Date: Oct 31 2026. Built for P16. Two helpers checked about 45 books with WebFetch and curl. Launch area: Union Square, 23rd St to 9th St, 3rd Ave to 6th Ave.

Key: CHECKED = fetched this session. INFERRED = not fetched. IA = Internet Archive (`archive.org/details/<id>`). Free = full text readable. Borrow = borrow-only on IA (search snippets only).

## Main findings
1. 1852 to 1927: almost every good book is free on IA with readable OCR text (CHECKED).
2. 1952 on: most books are borrow-only. IA's full-text search still returns short snippets from inside them (CHECKED).
3. One search link does the job for every book, free or borrow (CHECKED by Claude on King's Handbook and the 1939 WPA Guide):
   `https://archive.org/services/search/beta/page_production/?service_backend=fts&user_query=%22<phrase>%22%20AND%20identifier%3A<id>&page_type=search_results&hits_per_page=5`
   Drop the `identifier` part to search all of IA (finds which books mention a place).
4. WebFetch reads a free book's text in pieces of about 100K characters. It cannot scan a whole book, so search first, then read around the hit.
5. The text file is not always `<id>_djvu.txt`. Check `archive.org/metadata/<id>/files` first. `access-restricted-item: true` there means borrow-only.
6. Search variants: "Union Square", "Union Sq", "Union Pl", "Union-Square", "Fourteenth Street". Directories abbreviate. OCR misreads digits and letters ("Xew" for "New").
7. Not usable: IA's per-book "search inside" link, HathiTrust (blocked), Google Books (blocked, earlier test). Manhattan phone books 1927-2002 are not free online.

## The shelf
Snapshot years and their best books, best first.

### 1852
| Book | Pub | IA id | Free | Use for |
|---|---|---|---|---|
| Trow's (Doggett's) city directory 1852-53 | 1852 | `1852-new-york-city-city-directory` | yes | Who lived or traded at which address |
| Valentine's Manual of the Corporation | 1852 | `manualofcorpora1852newy` | yes | Officials, schools, churches with addresses |
| Lossing, History of New York City vol 2 | 1884 | `historyofnewyork02loss` | yes | 1830-1884 events in order (later, so secondary) |
| Miller's New York As It Is | 1865 (catalog says 1860) | `millersnewyorkas00mill_0` | yes | Hotels, Union Park, Washington statue |
| Foster, New York in Slices | 1849 | `newyorkinslices00fosgoog` | yes | Street life. Use with care |
| Belden, New-York: Past, Present, and Future | 1851 | `newyorkpastprese00beld_1` | yes | General; thin for this area |

### 1877
| Book | Pub | IA id | Free | Use for |
|---|---|---|---|---|
| Trow's directory 1876-77 | 1876 | `trowsnewyorkcity1876trow` | yes | Addresses |
| McCabe, New York by Sunlight and Gaslight | 1882 | `newyorkbysunligh00mcca` | yes | Most Union Square detail. Use with care |
| Appleton's Dictionary of New York | 1879 | `appletonsdictio00compgoog` | yes (WebFetch errored twice, curl fine) | A-Z institutions with addresses |
| Miller's New York As It Is | 1878 | `millersnewyorkas06newy` | yes | Hotels, theaters, squares |
| Disturnell, New York As It Was and As It Is | 1876 | `NewYorkAsItWasAndAsItIs` | yes | Centennial guide |
| Lamb, History of the City of New York vol 2 | c1877-80 | `historyofcityofn02lamb2` | yes | Narrative history |
| McCabe, Lights and Shadows | 1872 | `lightsshadowsofn00mccauoft`, Gutenberg #19642 | yes | Union Square chapter. Use with care |

### 1902
| Book | Pub | IA id | Free | Use for |
|---|---|---|---|---|
| King's Handbook of New York City | 1892 | `kingshandbookof00king` | yes | Buildings, clubs, stores, churches |
| Wilson, Memorial History vols 3 and 4 | 1893 | `memorialhistoryo03wilsuoft`, `memorialhistoryo04wilsuoft` | yes | Clubs, theaters, music, monuments |
| Trow's General Directory 1903 (parts 1-3) | 1903 | `trowsgeneraldir1903p1trow` | yes | Addresses (no 1901-02 found) |
| King's Photographic Views | 1895 | `kingsphotographi00king` | yes | Building captions |
| Baedeker, The United States | 1904 | `00490822.5400.emory.edu` | yes | Visitor's view |
| Hemstreet, Nooks and Corners of Old New York | 1899 | `nookscornersofol00hems3` | yes | Old landmarks |

### 1927
| Book | Pub | IA id | Free | Use for |
|---|---|---|---|---|
| Valentine's Manual of Old New York 1927 | 1926 | `ldpd_6734176_000` | yes | Ladies' Mile, 14th St |
| Stokes, Iconography vols 5 and 6 | 1926-28 | `ldpd_5800727_005`, `ldpd_5800727_006` | yes (INFERRED readable) | Dated timeline of events and buildings |
| Trow's directory 1922-23 | 1922 | `trowsgenerald192223p1trow` | not tested | Addresses |
| Rider's New York City | 1916 | `ridersnewyorkcit00riderich` | yes (INFERRED readable) | Hotels, theaters, stores |
| Valentine's Manual 1925, 1928 | 1924, 1928 | `valentinesmanual0000henr_r8a8`, `valentinesmanual0000unse_k7o0` | yes (INFERRED readable) | Old businesses |
| Asbury, Gangs of New York | 1927 | `gangsofnewyorkin0000unse` | yes | 14th St and Bowery lore. Use with care |

### 1952
| Book | Pub | IA id | Free | Use for |
|---|---|---|---|---|
| WPA New York City Guide | 1939 | `newyorkcityguide0000fran` | borrow (snippets CHECKED) | "Union Square District" pp 198-203 |
| New York Panorama (FWP) | 1938 | `newyorkpanoramac00federich` | yes | City essays |
| Kouwenhoven, Columbia Historical Portrait | 1953 | `columbiahistoric00kouw_0` | yes (rights unclear) | Captioned old pictures |
| Harlow, Old Bowery Days | 1931 | `oldbowerydayschr0000harl` | borrow | 14th St amusements |

### 1977
| Book | Pub | IA id | Free | Use for |
|---|---|---|---|---|
| AIA Guide to NYC | 1968 | `aiaguidetonewyor0000unse` | borrow | Building entries |
| Silver, Lost New York | 1967 | `lostnewyork0000silv_x8y8` | borrow (snippets CHECKED) | Demolished hotels, theaters |
| Goldberger, The City Observed | 1979 | `cityobservednewy00gold` | borrow | Architecture walks |
| Kate Simon, New York Places and Pleasures | 1973 | `newyorkplacesple0000kate` | borrow | Shops and restaurants |
| Goldstone and Dalrymple, History Preserved | 1974 | `historypreserved00gold` | borrow | Landmarks |

### 2002
| Book | Pub | IA id | Free | Use for |
|---|---|---|---|---|
| AIA Guide to NYC | 2000 | `aiaguidetonewyor0000unse_a0o0` | borrow | Buildings of the time |
| AIA Guide (1988, Ladies' Mile walk) | 1988 | `aiaguidetonewyor00will` | borrow (snippets CHECKED) | Union Square to 28th St walk |
| Encyclopedia of New York City | 1995 | `isbn_9780300055368` | borrow | Institutions, events |
| Gray, New York Streetscapes | 2003 | `isbn_9780810944411` | borrow | Building histories |

## Use with care (draft list)
A fact resting only on one of these is graded C at best and worded "According to <author> (<year>), ...".
- John F. Watson, Annals (1846): called "not always reliable", careless with sources (Wikipedia, itself uncited). Weak evidence for the label; keep it, since Stephen named him.
- George G. Foster (1849-50): sensational sketches (UC Press description). CHECKED.
- Herbert Asbury (1927): "more sensational journalism, indeed pulp fiction, than accurate history" (Gilfoyle, Journal of Urban History 2003). CHECKED.
- Joseph Mitchell: admitted composite and invented characters (New Republic review of Kunkel). CHECKED. Only matters for McSorley's.
- McCabe, Junius Browne, Matthew Hale Smith ("lights and shadows" genre): INFERRED, no named criticism found. Suggest: scenes are leads, addresses need a directory.

## Sources found (Stephen said yes, Oct 31)
Gap (CHECKED in hf5 text): researchers follow a lead's citations only for the one place. Nothing keeps a new source for later runs.
Proposed for the plan change:
1. Each researcher returns any period source it met that is not on the shelf or in Where to look first (title, year, link, what it held).
2. The lead appends these to a new tracker list "SOURCES_FOUND" (date, run, title, year, link, note).
3. A daytime session reviews the list and promotes good ones to the shelf or Where to look first.

## Failed or blocked
IA per-book search-inside link; HathiTrust; borrow-only text files (401); Rider's 1923, AIA 1978, Trow's 1901-02 not found; phone books not free online. Not yet checked: LPC designation reports, Gutenberg beyond 2 books, Faded Page.

## Fact-check
- One helper said the identifier-limited search errored; the other said it worked. Claude re-ran it on two books: it works (CHECKED).
- Hit counts come from one copy each; bad OCR hides mentions, so zero hits means "maybe absent".
- Several "free" books were read with curl only; WebFetch reading them is INFERRED.
- Books published years after a snapshot (Lossing 1884 for 1852) are secondary for that year.
- The 1949 White and 1953 Kouwenhoven free copies may be uploads with unclear rights; leave White off the shelf.

## Value test (Oct 31, CHECKED)
The 10 places kept so far for US-1852 were searched in the 6 books for 1849 to 1884, using the IA search link. Claude read the snippets and judged whether each hit was really about the place.
- 8 of 10 got at least one real period quote: Union Square (5 books), Free Academy (4), Clarendon Hotel (3), Croton fountain (3), St. Francis Xavier (2, incl. the 1852 directory with its address), Stuyvesant Pear Tree (2), Brevoort mansion (1, Lossing).
- Biggest single win: Stuyvesant Pear Tree, graded C, has a quote in Valentine's Manual 1852: "The pear tree which now stands at the corner of Thirteenth..." That is an 1852 source naming the place and its location.
- No hit: Roosevelt house (already A; hits were Roosevelt Street), University Place church (search too broad). Valentine Mott: only lists him as a professor, not his house.
- Limits: snippets only, judged by Claude, not run through the overnight grading rules. Upgrades are possible, not proven.
