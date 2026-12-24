# NYC Explorer phone apps: test wrapper

Puts web pages inside a real Android app and a real iPhone app, using [Capacitor](https://capacitorjs.com/). For now it holds only a self-check page: no stories, and nothing from the real app. The website does not use this folder.

## What the self-check proves
Each check prints one line, `SELFCHECK <name> OK` or `FAIL`, in the phone's log. The GitHub job "Mobile self-check" fails unless all of these say OK.

| Check | Android | iPhone |
|---|---|---|
| Our own street map is drawn, in all 12 parts of the picture | yes, network off | yes |
| The phone's location arrives | yes | yes |
| Nothing is requested from outside the app | yes | yes |
| A second page opens as itself | yes | yes |
| The back button returns | yes | not proven |
| An outside link leaves the app | yes | not proven |

Found on Dec 24 2026, with Capacitor 9.2.1:
- **iPhone location must go through Capacitor's plugin.** Asking the browser's way shows a second question, "localhost would like to use your current location".
- **Android gives wrong answers when asked for part of a file** (byte ranges). So the map file is loaded once and sliced in the page.

These run on pretend phones. They do not show speed on real phones, or that a store will accept the app.

## Working on it
Needs Node 24. The iPhone app builds only on a Mac, so GitHub builds it (`.github/workflows/mobile-selfcheck.yml`).

```
npm ci
npm run sync
cd android && ./gradlew assembleDebug
```

- `selfcheck/` holds the pages. `www/` is built from it and not committed.
- `selfcheck/map-crop.pmtiles` is a small crop around Union Square from a [Protomaps](https://docs.protomaps.com/basemaps/downloads) build. Map data © OpenStreetMap contributors, ODbL. Keep the full Manhattan file (24 MB) out of this repository.
- `app.nycexplorer.trial` is a test id. A store id is permanent, so the real one is chosen later.
- Never commit signing keys here. This repository is public.
