# Wet Trail Damage Model: standalone version with live data

Brief for Claude Code. Written 2026-12-05 by Claude in a chat session with Sam. Read this first, then `docs/research-notes.md`.

## What this is

A single-file web page that estimates when a mountain bike trail is dry enough to ride without rutting it, given rain, temperature, humidity, wind, cloud, soil type, tree cover, slope direction, and time since rain. First target: DuPont State Recreational Forest near Brevard NC (35.2, -82.6), sandy granitic soil.

A working version already exists as a Claude artifact. It cannot call other websites, so it uses a link-and-paste import (open a public data link, copy the text, paste it into the page). This project replaces the paste step with direct fetch calls so the page loads live weather and soil data itself. The model and screen layout stay the same.

## Status (2026-12-05, second session)

The page now fetches everything itself. `README.md` is the full description of how it works; keep it current with any change. Summary of what was added:

- Zip code search (`src/area.js` logic, `src/live.js` network): Zippopotam.us -> trails from the weekly trail index in `data/trails/` (built by `.github/workflows/trail-index.yml` from Geofabrik extracts) or live Overpass servers with fallback -> Open-Meteo weather (7 past + 7 forecast days, batched by 0.1-degree cells) + USDA Soil Data Access (multi-point query) + Open-Meteo elevation (slope and facing direction) -> model run per trail -> sortable table.
- Detail view fetches weather, soil survey, SoilGrids (second opinion, disagreement shown) and terrain for the selected point. Paste boxes remain as a fallback that opens when a fetch fails.
- Work items 1 to 5, 7 and 8 from the original brief are done. Item 6 (National Weather Service cross-check) is not done; api.weather.gov answered a browser request on 2026-12-05.
- Real responses are in `tests/fixtures/` (see its README). Tests: `node tests/test_area.js`, `node tests/browser_test.js` (Playwright for Node; the Python `itest.py` and `shot.py` are the old paste-version scripts).
- The model physics and `CAL` were not changed. `buildCfg` now takes an optional `st.slope` (degrees) from terrain; the default stays 12. `parseOpenMeteo` takes optional `{back, span}`.

## Mode since 2026-12-08

The page lists only Sam's recorded ride areas (`data/my_rides.json`, git-ignored, built by `scripts/my_rides.py` from ~/Documents/MTB_DAQ). The OpenStreetMap trail search and filters were removed from the page (`opts.mineOnly` in `TrailLive.findTrails`); their code and the weekly index remain (the index supplies town names). Sam's local clone is updated by git bundle, not pull; see project memory.

## Files

- `src/model.js`: the physics (global `TrailModel`). Do not change without the rules below.
- `src/app_logic.js`: page logic with no screen code (global `TrailApp`).
- `src/area.js`: trail search, grouping, difficulty mapping, weather cells, soil survey query and parser, terrain math, per-trail evaluation (global `TrailArea`). No network calls; tested in Node.
- `src/live.js`: fetch with timeouts, local-storage cache, trail index then Overpass fallback, full pipeline (global `TrailLive`).
- `src/template.html`: the page, with `/*MODEL*/`, `/*LOGIC*/`, `/*AREA*/`, `/*LIVE*/` markers.
- `build.js`: inlines the four scripts and writes `dist/index.html`. Commit `dist/index.html` after building.
- `scripts/build_trail_index.js` and `.github/workflows/trail-index.yml`: weekly trail index.
- `tests/`, `docs/research-notes.md`, `reference/`: as before.

## Hosting

Opened from a file, the page's origin is `null`, so it only works if each service allows any origin. Open-Meteo is widely reported to (secondary sources). For phone use, host the single `dist/index.html` somewhere with a normal web address (GitHub Pages is a free option). Do not add a framework or build chain; the single-file design is deliberate.

## Rules for changes

- Do not change the fitted constants (`CAL` in `src/model.js`) or the physics without rerunning `tests/tune.js` and updating the calibration table in the page and in `docs/research-notes.md`.
- Keep the calibration table, the evidence list and the method notes visible in the page. The model is fitted to nine rule-of-thumb targets (five trace to a stated guideline, four are interpolations), so agreement with them is a fit, not a test. Typical miss is about a factor of 1.6. Do not add wording that implies measured accuracy.
- Keep anything that is an assumption labeled as one (canopy, wind-shelter and slope multipliers; the 18-hour thaw hold; the rock slab drying time; default cloud, humidity and wind).
- Known model failures to keep stated: winter drying runs 1.5 to 2 times too slow, clay dries far too fast, any rain above about 1 in gives the same answer, and rock slab mode does not model moss, lichen or frost slickness.
- Do not claim a fetch works until it has been run against the live service from a real browser. Say which parts were tested and which were not.

## How Sam wants answers

Direct and honest; no flattery or praise of his inputs; say plainly when something is wrong or unclear. Do not introduce acronyms unless they are common (GPS is fine); spell out or avoid others. State source confidence and answer confidence for factual claims. He is an engineer, so technical detail is welcome.

## Unverified at the first handoff (kept for history; the first four were confirmed live on 2026-12-05)

- Open-Meteo allows browser requests: from third-party guides, not tested.
- Soil Data Access allows cross-origin POST and the query shape above: from one training guide and memory, not tested.
- SoilGrids browser access and uptime: unknown.
- Whether the Open-Meteo daily variables above all exist as named: not checked against a live response.
- The soil-survey series for DuPont (Evard, Edneyville, Ashe; sandy loam): from a county soil survey, read in chat.
