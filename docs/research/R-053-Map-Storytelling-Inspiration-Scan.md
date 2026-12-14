# R-053: Map storytelling inspiration scan

Date: October 31 2026. Author: Claude. Status: input to the design system (NYC Explorer Design System artifact).
Labels: CHECKED = read on the source page this session. INFERRED = from a headline or summary only.

## The 9 best references, and what to borrow

| # | Site | What it does well | Borrow for NYC Explorer |
|---|------|------------------|-------------------------|
| 1 | NYT "Reshaping New York" (2013, ICA MapCarte pick) | One red accent only, tap anywhere to advance, maps blur then sharpen between steps, labels on soft knockouts, very few words (CHECKED) | One accent colour. Tap-anywhere "next" on phone. Blur-in transitions. |
| 2 | HistoryMaps (Mapbox blog) | Timeline paired with map, a Play button that flies the camera to each event, storybook fog when zoomed, drop caps (CHECKED) | A "Play this walk" mode for people exploring from home (the France use case). |
| 3 | NYPL Map Warper / "NYC Time Machine" | Old atlas sheets lined up on today's map (INFERRED from headlines) | The atlas fade: the chosen year's atlas under today's streets. Source of aligned plates. |
| 4 | Layers of London (built on Humap) | Many historic map layers over the modern city, with trails (CHECKED that Humap powers it; opacity control INFERRED) | A then/now fade slider. Curated trails. |
| 5 | NYPL OldNYC | About 80,000 historic photos pinned to the map (INFERRED from 6sqft headline; CHECKED it maps NYPL photos) | Period photos as "delights" when the walker reaches a corner. |
| 6 | 1940s.nyc and 80s.nyc | Tax photos of nearly every building, by street (CHECKED: 80s.nyc has about 800k building photos) | "See this building then" on a place card. |
| 7 | NBC "Built to keep Black from white" (Shorthand list) | Series of maps ending in a then vs now comparison (CHECKED) | End a walk with a then vs now summary. |
| 8 | NBC "Ukraine attacked" and Sky "Gaza: a year of war" | Map fixed at the side, updating as you scroll; before/after reveal (CHECKED) | Desktop layout: map stays put, story scrolls beside it. |
| 9 | TimeMap.org by MapTiler | Map of the Year 2024, Czech Cartographic Society (CHECKED) | Proof that a time-slider history map can win on design. |

## Principles that feed the design system

1. The map is the hero: full screen, chrome kept thin.
2. One accent colour (brick red) for "look here". Everything else is calm paper and ink.
3. Time is a first-class control: era picker plus then/now fade, always reachable.
4. Period images are the beauty: atlas plates and photos, credited.
5. Few words per step; short, warm, factual.
6. Cinematic but kind: fly-to and blur-in transitions, turned off for reduced-motion users.
7. Academic face: every fact can show its source in one tap.
8. Two layouts from day one: phone (bottom sheet) and desktop (side panel, Play mode).

## Not checked this session

Mapping Inequality (University of Richmond) and Columbia's Mapping Historical New York came up in results but their pages were not read. Worth a look before mockups.

## Sources

- https://mapdesign.icaci.org/2014/04/mapcarte-92365-reshaping-new-york-by-the-new-york-times-2013/
- https://www.mapbox.com/blog/historymaps-how-i-built-it
- https://viewing.nyc/map-porn-view-historical-city-maps-perfectly-aligned-with-nyc-time-machine/
- https://docs.yesterdays.maprva.org/other/similar-projects/
- https://www.6sqft.com/new-york-public-library-releases-interactive-map-of-its-80000-historic-photos/
- https://shorthand.com/the-craft/10-examples-interactive-maps/
- https://community.oldmapsonline.org/nl/news/2025/06/weve-won-the-map-of-the-year-2024
