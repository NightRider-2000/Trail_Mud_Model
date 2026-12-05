# Wet Trail Damage Model: standalone version with live data

Brief for Claude Code. Written 2026-12-05 by Claude in a chat session with Sam. Read this first, then `docs/research-notes.md`.

## What this is

A single-file web page that estimates when a mountain bike trail is dry enough to ride without rutting it, given rain, temperature, humidity, wind, cloud, soil type, tree cover, slope direction, and time since rain. First target: DuPont State Recreational Forest near Brevard NC (35.2, -82.6), sandy granitic soil.

A working version already exists as a Claude artifact. It cannot call other websites, so it uses a link-and-paste import (open a public data link, copy the text, paste it into the page). This project replaces the paste step with direct fetch calls so the page loads live weather and soil data itself. The model and screen layout stay the same.

## Files

- `src/model.js`: the physics (global `TrailModel`). Hourly five-layer water balance, FAO-56 evaporation, freeze/thaw state, risk index. Also holds the soil presets (`SOILS`) and the fitted constants (`CAL`).
- `src/app_logic.js`: page logic with no screen code (global `TrailApp`). Builds the model config from page state, picks events and verdicts, holds the trail network list (`NETWORKS`), and has the parsers `parseOpenMeteo(text, todayStr, nowHr)` and `parseSoilGrids(text)` plus the URL builders `openMeteoUrl`, `soilGridsUrl`, `nwsUrl`.
- `src/template.html`: the page (styles, markup, chart, event handlers). Contains `/*MODEL*/` and `/*LOGIC*/` markers.
- `build.js`: inlines the two scripts into the template and writes `dist/index.html`. Run `node build.js`. The result is one self-contained file.
- `reference/paste-version-as-published.html`: the currently published paste version, for comparison.
- `tests/`: Node tests for the model and logic, plus Playwright browser scripts (`itest.py`, `shot.py`). `tests/tune.js` prints the calibration table.
- `docs/research-notes.md`: findings, calibration table, evidence list and confidence levels.

The import handlers to replace are in `src/template.html` around the `omImport` and `sgImport` click listeners (search for those names). The paste boxes `omPaste` and `sgPaste` are in the "Place, weather and soil" section.

## First steps

1. `node build.js`, then confirm `dist/index.html` opens in a browser with no console errors.
2. `node tests/test_et0.js` should print an evapotranspiration value of 3.87 to 3.88 mm/day (the FAO-56 Example 18 reference is 3.88). `node tests/test_logic.js` and `node tests/tune.js` should run without errors. `tune.js` output should match the calibration table in `docs/research-notes.md` (checked at handoff: all nine rows match except sandy loam, summer, 1 in, which prints 37 in `tune.js` and 38 in the page and `test_logic.js`; the cause was not investigated).
3. `python3 tests/itest.py` needs Playwright (`pip install playwright`, then `playwright install chromium`). It exercises search, a bad paste, a weather import and a soil import using sample data.

## Work to do

Do these in order. Keep the paste boxes as a fallback that appears when a fetch fails.

1. **Weather fetch (Open-Meteo).** Add a fetch of `TrailApp.openMeteoUrl(lat, lon)` and pass `response.text()` to the existing `parseOpenMeteo`. Use plain `fetch(url)` with no custom headers. Add a timeout (10 seconds, `AbortController`). If the response is `{"error":true,"reason":...}`, show the reason. Show "Forecast fetched at HH:MM from Open-Meteo" on success. Fetch when a network is picked or coordinates change, plus a refresh button.
2. **Capture real responses first.** Before trusting the parser, save a real Open-Meteo response and a real SoilGrids response as `tests/fixtures/*.json`. The current tests use sample data Claude wrote from the documented format; it has never been run against a live response. Confirm the variable names in the URL exist (`precipitation_hours`, `relative_humidity_2m_mean`, `cloud_cover_mean`, `wind_speed_10m_mean`). If one is missing the parser fills a default and says so, which hides a wrong name.
3. **Official soil survey lookup (USDA Soil Data Access).** New function plus parser. Reported to accept cross-origin POST from any webpage (source: a soil-survey training guide, secondary). Endpoint `https://sdmdataaccess.sc.egov.usda.gov/Tabular/post.rest`, body as form data with `query` (SQL) and `format=JSON+COLUMNNAME`. Point-to-map-unit function reported as `SDA_Get_Mukey_from_intersection_with_WktWgs84('point(lon lat)')`; then join the component and horizon tables for the dominant component's sand, silt and clay in the top horizon, plus drainage class and component name. The table and column names are from memory and unverified: test the query with `curl` first and fix it against the real response. Map the result to a preset with the existing `textureClass` and `TEX_PRESET`. Where this works, make it the default soil and show SoilGrids as a second opinion. For DuPont the survey says sandy loam and SoilGrids says sandy clay loam, so expect a disagreement and show it rather than hiding it.
4. **SoilGrids fetch.** Same pattern as weather. ISRIC's documentation says its REST service was temporarily paused and is in beta; it answered a test request on 2026-12-05. No evidence either way on browser access. If it fails, say so plainly and fall back to the paste box.
5. **Rain that already fell.** The Dec 5 preset hard-codes "1.2 in ended 6 AM Saturday", which was Sam's premise, not a measurement. With `past_days=2` the live fetch gives rain for the previous two days from the weather model, not from a rain gauge. Label it as model data. Consider letting the user override it.
6. **Optional: National Weather Service cross-check.** `https://api.weather.gov/points/{lat},{lon}` is reported to be browser-accessible, but a custom `User-Agent` header from browser code fails the cross-origin preflight check (weather-gov/api discussions 312 and 806). Use plain `fetch` with no custom headers. The point lookup returns links to the forecast and gridpoint data; the exact fields are unverified. Use it only to show a second set of rain totals next to Open-Meteo.
7. **Trail search.** Keep the embedded `NETWORKS` list for now. Only DuPont's soil is sourced; the other four are assumptions (see `soilSrc`). If adding live place search (OpenStreetMap Nominatim or the Open-Meteo geocoder), read the usage policy first, keep it to one request per user action, and show where the result came from. The Open-Meteo geocoder returned nothing for "DuPont" in a test.
8. **Fixtures and tests.** Replace the hand-written samples in `tests/itest.py` with the captured real responses, and add a Playwright test that intercepts the fetch calls and returns the fixtures, plus one that returns errors and confirms the fallback appears.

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

## Unverified at handoff (all confidence medium or lower)

- Open-Meteo allows browser requests: from third-party guides, not tested.
- Soil Data Access allows cross-origin POST and the query shape above: from one training guide and memory, not tested.
- SoilGrids browser access and uptime: unknown.
- Whether the Open-Meteo daily variables above all exist as named: not checked against a live response.
- The soil-survey series for DuPont (Evard, Edneyville, Ashe; sandy loam): from a county soil survey, read in chat.
