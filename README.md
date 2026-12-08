# Trail Mud Model

A single web page that estimates when mountain bike trails are dry enough to ride without rutting them. Since 2026-12-08 it lists only **your recorded ride areas** (from your MTB_DAQ logger files, see [Your own rides](#your-own-rides)); for each it pulls past and forecast weather, measured rain from airport gauges, the USDA soil survey and terrain slope, and runs a soil water model to say how wet the tread is now and when it should be ready.

The earlier OpenStreetMap trail search (find rated trails within 60 miles of a zip code, with filters) was removed from the page at Sam's request because his own rides are what matter. Its code is still in `src/area.js` and `src/live.js`, and the weekly trail index is still built, because the page reads town names from it. The sections below that describe the trail search, filters and OpenStreetMap ratings describe that earlier mode.

It is a heuristic model checked against published wait-time rules of thumb. It is **not** a measurement of any real trail, and its typical miss is about a factor of 1.6 (see [Accuracy and known failures](#accuracy-and-known-failures)).

- Page: `dist/index.html` (one self-contained file). To run it from your own computer, double-click `start.command` (Mac). It can also be hosted with GitHub Pages (see [Hosting](#hosting)).
- It runs automatically on load. The zip code (default 29607, Greenville SC; `?zip=28712` in the address, or the last one you entered) only sets where the "Distance from" field is measured from. The default is `DEFAULT_ZIP` in `src/template.html`.
- It needs `data/my_rides.json`, which `start.command` builds from `~/Documents/MTB_DAQ`. Opened any other way (plain file, GitHub Pages) it says no recorded rides were found.

## Contents

1. [How to use it](#how-to-use-it)
2. [What happens when you search](#what-happens-when-you-search)
3. [Data sources and how often they update](#data-sources-and-how-often-they-update)
4. [Trail ratings and coverage](#trail-ratings-and-coverage)
5. [The model](#the-model)
6. [Topography](#topography)
7. [Accuracy and known failures](#accuracy-and-known-failures)
8. [Request limits and caching](#request-limits-and-caching)
9. [Files](#files)
10. [Building and testing](#building-and-testing)
11. [Hosting](#hosting)
12. [What was tested and what was not](#what-was-tested-and-what-was-not)
13. [Better trail sources](#better-trail-sources)
14. [Your own rides](#your-own-rides)
15. [License](#license)

## How to use it

1. Start the page with `start.command`. Every ride area in `data/my_rides.json` is listed; there is no search radius and no filtering. **Update** reruns it (for example after changing the zip code used for distances, or the tree cover setting).
2. Ratings and notes come from what you type into `data/my_rides.json` (0 white, 1 green, 2 blue, 3 black, 4 double black).
3. The status list shows each data source as it loads, with the time it was fetched. A red dot means that source failed, with the reason.
4. The list shows every trail that passes the filters as a tall card, nearest first, with every field labeled so nothing scrolls sideways. Each card ends with a 10-day chart (3 days back, 7 ahead): daily rain bars in inches (solid for past days, pale for forecast) above a band showing the model's hourly damage risk (green below 0.25, yellow moderate, red high or thawing, blue frozen), with the risk as a black line, a dashed line at now and a green line at the model's ride-ready time. Click a column name in the bar above the cards to sort (for example by **Plan on** to see what dries first, or **Trail length** for the longest). Columns:
   - **Town**: the nearest city, town or village in OpenStreetMap, as "Town, ST". When the town center is 3 miles or more away, the distance is shown under it. In the trail index the state comes from which state's extract the town is in; from the live servers it comes from the town's own state tag, or else is assumed to be the zip code's state (marked "state assumed").
   - **Trail length**: total mapped length of all the trail's segments, in miles. "Some segments missing" means part of the trail had no geometry; "unknown" means none did.
   - **Elevation gain**: approximate feet of climbing along the trail's mapped line. See [Topography](#topography). Shows "loading…" for a few seconds after the table appears.
   - **Distance from (zip)**: straight-line distance from the zip code's center point to the trail's evaluation point, not driving distance.
   - **Now**: model damage risk at the current hour (low below 0.25, moderate to 0.6, high above, or frozen / thawing).
   - **Plan on**: the later of the model's low-risk time and the early end of the rule-of-thumb window. Under it, the model time and the rule time separately.
   - **Rain, last 2 days / Next 2 days**: inches. Past rain is measured at the nearest National Weather Service airport gauge within 25 miles when there is one (the cell names it, for example "gauge KGMU, 4 mi", and says how many past days fell back to the model); otherwise it is the Open-Meteo weather-model estimate. Next 2 days is always the Open-Meteo forecast.
   - **Soil**: texture from the USDA soil survey at the trail point (dominant soil component, top horizon), or "assumed loam" when the survey has no data there.
   - **Terrain**: gentle, rolling, hilly or steep, with slope percent and the direction the ground faces.
5. **Details** loads a trail into the full model view below the table: verdict, hour-by-hour chart, the 14-day weather table (editable, so you can override past rain with a gauge reading), soil survey and SoilGrids side by side, and terrain. The nearest trail is loaded there automatically after each search.
6. The **Place, weather and soil** box also works without a zip code: pick one of the five starter networks or type coordinates, and it fetches the same live data for that point. If a fetch fails, a manual paste fallback opens.

## What happens when you search

```
zip code ──> Zippopotam.us ──> latitude, longitude
                                   │
trail index (data/trails, weekly) ─┤── falls back to live OpenStreetMap Overpass servers
                                   ▼
                     trail segments with ratings
                                   │  group by name, split clusters > 3 km apart,
                                   │  drop bikes-not-allowed, filter by rating and distance
                                   ▼
                     trails (one evaluation point each)
          ┌────────────────────────┼─────────────────────────┐
          ▼                        ▼                         ▼
 Open-Meteo forecast       USDA Soil Data Access      slope and facing
 7 past + 7 forecast days  soil texture per point     (trail index; Open-Meteo
 one call per 50 areas     one query per 40 points     elevation as fallback)
 (areas = 0.1° cells)
 + weather.gov airport
   gauges: measured past
   rain, nearest within 25 mi
          └────────────────────────┼─────────────────────────┘
                                   ▼
                  model run per trail (hourly, 14 days)
                                   ▼
                     table + detail view + chart
```

Details:

- **Zip code to location.** `https://api.zippopotam.us/us/<zip>` returns the zip code's center point.
- **Trails.** First the page reads `data/trails/index.json`, a trail index that a GitHub Action rebuilds every Monday from OpenStreetMap extracts (see [Request limits and caching](#request-limits-and-caching)). If the zip code is outside the indexed states, or the index cannot be read (for example when the page is opened as a local file), it asks the public Overpass servers directly, trying four in turn (overpass-api.de, maps.mail.ru, overpass.private.coffee, overpass.kumi.systems) and then all four once more after 4 seconds.
- **Grouping.** OpenStreetMap stores a trail as many short segments ("ways"). Segments with the same name are joined; same-named segments more than 3 km apart become separate trails (marked "section 2" and so on). Segments tagged `bicycle=no`, `mtb=no`, `access=no` or `private`, and footways without explicit bike access, are dropped. A trail's rating is the hardest rating on any of its segments; the table shows a range when segments differ ("Blue to black").
- **Trail length.** The sum of the lengths of the trail's segments, measured along their mapped lines. The trail index stores each segment's length when it is built; the live Overpass request asks for segment geometry (`out geom`) and the page measures it. Mapped lines are simplified, so lengths run a little short on twisty singletrack (answer confidence: medium). Segments that share a name are summed, so an out-and-back mapped as one line counts once, and a loop mapped as several pieces counts all of them.
- **Evaluation point.** Each trail is evaluated at the segment center closest to the middle of all its segments. Long trails get one answer for their whole length.
- **Weather areas.** Trails are grouped into 0.1-degree cells (about 11 km north-south, 9 km east-west at 35° N). Every trail in a cell uses the weather at the cell center. Open-Meteo's own model grid is about 3 to 11 km in the US, so this costs little accuracy and cuts the number of locations by 5 to 10 times.
- **Measured rain.** In parallel the page asks the National Weather Service for the observation stations near the zip code, keeps up to the 2 nearest within 25 miles of each weather area (at most 20), and downloads about 7 days of their reports (4 at a time, a few pages each). Each trail then uses its nearest station within 25 miles for past rain. The status line says how many gauges answered.
- **Model run.** The page builds 14 days (7 past, 7 forecast) of daily highs, lows, rain, rain hours, humidity, cloud and wind, starts the soil at "typical for this climate" 7 days ago, and runs the hourly model to the end of the forecast. The 7 past days let real rain set the starting wetness instead of a guess.

## Data sources and how often they update

| What | Source | Update frequency (source confidence) | Notes |
|---|---|---|---|
| Zip code location | [Zippopotam.us](https://www.zippopotam.us/) | Static postal data; rarely changes (medium) | Free, no key. Returns one center point per zip code. |
| Trails and ratings | [OpenStreetMap](https://www.openstreetmap.org/) | Edits appear on Overpass within minutes (high). The trail index here is rebuilt weekly from [Geofabrik](https://download.geofabrik.de/) extracts, which Geofabrik refreshes daily (high) | Volunteer-mapped. See [coverage](#trail-ratings-and-coverage). |
| Measured past rain | [National Weather Service API](https://www.weather.gov/documentation/services-web-api) station observations (automated airport stations, ASOS) | Hourly reports, available within minutes (high) | Hourly rain is read from each routine report's rain group (`Pnnnn`, hundredths of an inch) because the parsed rain field is sometimes empty. Reports marked `PNO` (gauge out) are skipped. Past days with at least 12 reported hours use the gauge; with 12 to 19 hours (the feed drops some reports) the larger of gauge and model; otherwise the model. Today uses the larger of the gauge so far and the model's whole day. Station list from `/points/{lat},{lon}/stations`, up to 2 nearest stations per weather area, at most 20 per search. Free, no key. |
| Past and forecast weather | [Open-Meteo forecast API](https://open-meteo.com/en/docs) | Open-Meteo states its US models (NOAA GFS and HRRR among them) update hourly to every few hours (medium-high) | `past_days=7` values are the weather model's own recent estimates, not gauge readings, so past rain is replaced by gauge rain where available (above). Temperature, humidity, wind and cloud for past days still come from here. Free for non-commercial use, no key. |
| Soil texture (default) | [USDA Soil Data Access](https://sdmdataaccess.sc.egov.usda.gov/) (the national soil survey database) | NRCS refreshes official soil survey data once a year (the Annual Soils Refresh, usually early autumn) (medium-high) | Mapped from field survey work; the better source. |
| Soil texture (second opinion) | [ISRIC SoilGrids](https://www.isric.org/explore/soilgrids) | Static model release (SoilGrids 2.0, 2020); not updated regularly (medium) | Computer-made 250 m world map. Only used in the detail view, and shown next to the survey, because the service is labeled beta and is rate-limited. |
| Elevation and slope | [Open-Meteo elevation API](https://open-meteo.com/en/docs/elevation-api) (Copernicus 90 m elevation model) | Static terrain data (high) | Used for slope, the direction the ground faces, and elevation. |

For DuPont State Recreational Forest (35.2, -82.6), the soil survey gives Ashe sandy loam (70% sand, 14% clay, somewhat excessively drained) and SoilGrids gives sandy clay loam (46% sand, 29% clay). The page shows that disagreement instead of hiding it, and uses the survey.

## Trail ratings and coverage

Ratings come from two OpenStreetMap tags:

| Tag | Meaning | Used as |
|---|---|---|
| `mtb:scale:imba` | The green-blue-black system. 0 easiest (white), 1 green, 2 blue, 3 black, 4 double black | Taken as is. Preferred when both tags exist. |
| `mtb:scale` | European technical scale S0 to S6 (technical difficulty only, not fitness or exposure) | Converted by this page: S0 green, S1 blue, S2 black, S3 and up double black. **This conversion is my approximation** (answer confidence: low-medium). |

Coverage is the weakest part of the page:

- Within 60 miles of Brevard NC on 2026-12-05, OpenStreetMap had about 235 rated segments (96 trail names) out of about 2,100 bike-allowed paths. So most mapped trails have no rating and are hidden unless you tick "Include bike trails with no rating". Unrated trails included that way are limited to paths tagged `mtb=yes/designated` or `bicycle=designated`.
- Whole trail systems can be missing or only partly rated. Examples seen in that search: Paris Mountain State Park is rated with the technical scale only; Bent Creek is rated with the green-blue-black tag.
- Forest roads and tracks that mappers rated (for example Headwater Road in Pisgah) appear and are labeled "forest road or track".
- Trail closures are not in any of this data. Check the land manager.

Improving OpenStreetMap ratings for your local trails directly improves this page: add `mtb:scale:imba` to trails at [openstreetmap.org](https://www.openstreetmap.org/).

## The model

Unchanged from the handoff version (`src/model.js`); the fitted constants were not touched.

- **Soil.** Five layers, 25, 25, 50, 100 and 200 mm thick, hourly steps. Water drains downward at K = Ksat × Se^n (Clapp-Hornberger), with saturated conductivity Ksat from Rawls texture averages. Compacted tread conducts at 25% of the undisturbed rate (fitted).
- **Evaporation.** FAO-56 Penman-Monteith daily reference evaporation, spread over daylight hours, with canopy shade, wind shelter and slope-direction multipliers. The code reproduces FAO-56 Example 18 (3.88 mm/day) to within 0.01. The canopy, wind-shelter and slope multipliers are my estimates, not from FAO.
- **Risk.** 0 to 1, from relative saturation of the top 5 cm and top 20 cm. "Low risk" means below 0.25 for three hours in a row.
- **Freeze and thaw.** Frozen surface and base is rideable. Thaw over a frozen base sets risk to 1 and holds it 18 hours. Those thresholds are my choice (assumption).
- **Rock slab mode.** For trails tagged with a rock surface: a 2 cm film that sheds water in about 2 hours. It ignores moss, lichen and frost slickness.
- **Rules of thumb.** For each rain event above 0.25 in, the page also shows the published wait window: 24 to 48 hours per inch for sandy or granitic soil, 48 to 96 for finer soil.
- **Soil mapping.** Survey sand and clay percent go through the USDA texture triangle to one of seven model presets (sandy loam uses the DuPont preset, sandy clay loam its own, and so on).
- **Inputs that are assumptions** (labeled in the page): tree cover (one setting for all trails), "typical" starting wetness 7 days back, free-draining subsoil, rain timing within each day (centered on midday, from the daily rain-hours value), and defaults for any missing cloud, humidity or wind value.

## Topography

Each trail point gets five elevations from the Open-Meteo elevation API: the point and points 100 m north, east, south and west. From those the page computes:

- **Slope** (percent and degrees) and **the direction the ground faces** (downhill direction). Slopes under 4° count as flat.
- **Hilliness label**: gentle under 5%, rolling 5 to 15%, hilly 15 to 30%, steep above 30%.

How it is used: the facing direction sets the model's slope direction (south, east/west, north or flat), and the slope angle (capped at 35°) replaces the old fixed 12° in the sun-on-slope calculation. So a north-facing slope gets less sun and dries slower, a south-facing one faster.

**Elevation gain (table column and filter).** Worked out in the weekly GitHub job, not in your browser: each mapped segment is sampled every 100 m along its line, elevations come from the Copernicus 90 m elevation model (public files on AWS, read by `scripts/add_elevation.py` with bilinear interpolation), and rises and drops of 1 m or more between samples are added up. The value shown is the larger of total ascent and total descent, so it does not depend on which direction a mapper drew the line; for a one-way downhill trail it is mostly descent. The same job stores the five elevations used for slope and facing direction, so a search from the trail index makes no elevation calls at all. For trails that come from the live Overpass servers instead, the page looks up elevation gain for the nearest 15 trails on screen only, because the free elevation service allows only a few hundred points a minute (a 98-trail search would take about 8 minutes); the rest show "not looked up". Accuracy: the 90 m terrain model smooths short punchy climbs and switchbacks, so gain usually reads low on technical singletrack, and sections on bridges or cut into hillsides can be off (answer confidence: low-medium; use it to compare trails, not as a ride stat). It is not used by the drying model.

What it does **not** do: the model does not move water downhill. Steep trails shed surface water faster and valley bottoms collect it, and neither effect is modeled. Confidence in the topography adjustment: medium for the direction and slope numbers (90 m terrain data smooths small features; a trail on a side-cut may face differently from the hillside); low for how much it changes the drying time, because the sun multiplier itself is an assumption.

## Accuracy and known failures

The model was fitted to nine rule-of-thumb wait times (five trace to a stated guideline, four are interpolations), so agreement with them is a fit, not a test. No measured trail data was used.

| Case | Rule (h) | Model (h) |
|---|---|---|
| Sandy loam, summer, 0.5 in | 24 | 28 |
| Loamy sand, summer, 0.5 in | 24 | 26 |
| Sandy loam, summer, 1 in | 36 | 37 to 38 |
| Sandy loam, winter, 1 in | 48 | 74 |
| Sandy loam, winter, 0.5 in | 36 | 72 |
| Loam, summer, 0.5 in | 36 | 44 |
| Clay loam, summer, 0.5 in | 48 | 27 |
| Clay, summer, 0.5 in | 60 | 21 |
| Sandy loam, summer, 3 in | 72 | 38 |

Typical miss: about a factor of 1.6. Known failures:

- Winter drying runs 1.5 to 2 times too slow.
- Clay dries far too fast.
- Any rain above about 1 in gives about the same answer.
- Rock slab mode ignores moss, lichen and frost.
- Past rain comes from airport gauges, which sit in valleys and flat ground up to 25 miles from a trail. Mountain rain can differ a lot over that distance, and storms are often heavier on ridges. Where no gauge is near, past rain is the weather-model estimate, which can be badly off: on 2026-12-04 near Greenville the model gave 0.14 in while the Greenville Downtown gauge measured 0.56 in. You can still override any day in the day table.
- The trail detail view opened from the table uses the same gauge rain. A detail view for a custom point or starter network (not from the table) still uses model rain only.

The "sandy loam, summer, 1 in" row prints 37 in `tests/tune.js` and 38 in the page; the cause was not investigated (from the handoff).

The best way to improve accuracy is data: a soil-moisture probe 5 to 10 cm deep in a trail tread, logged against rain.

## Request limits and caching

- **Trail index.** `.github/workflows/trail-index.yml` runs every Monday (and on demand). It downloads Geofabrik extracts for the states in its `STATES` list (now North Carolina, South Carolina, Georgia, Tennessee, Virginia), keeps only mountain-bike-relevant ways plus city, town and village points with `osmium`, and writes 1-degree tiles to `data/trails/` (each tile holds trail segments with their length, elevation gain and center elevations, and towns with their state). A second step, `scripts/add_elevation.py`, adds the elevation values from the Copernicus 90 m elevation model. The page reads only the tiles its search circle touches. This keeps the page working when the public Overpass servers are overloaded, which they were for most of 2026-12-05, and keeps load off those volunteer servers. To cover more of the country, add Geofabrik state names to `STATES`. Limitation: coverage is checked with each state's bounding box, so near a border with an unlisted state some trails can be missing without warning.
- **Browser cache.** Responses are kept in the browser's local storage: zip codes 30 days, trail lists 1 day, soil 30 days, elevation 90 days, SoilGrids 30 days, weather 1 hour. **Refresh weather and soil** clears the cache.
- **Batching.** One weather call per 50 areas, one soil query per 40 points, one elevation call per 20 trails. A 60-mile search near Brevard with rated trails only is about 1 trail request, 2 to 3 weather calls, 2 to 3 soil queries and 5 elevation calls.
- **Cap.** At most 300 trails (nearest first) are evaluated.
- Open-Meteo's free tier is for non-commercial use with a daily call limit (10,000 a day as I recall its terms; source confidence medium). Overpass asks heavy users to stay well under about 10,000 queries a day (source confidence medium). One search here is about a dozen calls in total.

## Files

| Path | What it is |
|---|---|
| `scripts/my_rides.py` | Builds `data/my_rides.json` (not in Git) from your MTB_DAQ ride recordings. See [Your own rides](#your-own-rides). |
| `start.command` | Mac launcher: double-click to serve this folder on `localhost:8765` and open the page (see [Hosting](#hosting)). |
| `src/model.js` | The physics (`TrailModel`): soil presets, fitted constants, hourly simulation. |
| `src/app_logic.js` | Page logic without screen code (`TrailApp`): scenario building, verdicts, rules of thumb, starter networks, Open-Meteo and SoilGrids parsers. |
| `src/area.js` | Trail search and batch evaluation (`TrailArea`): zip parsing, Overpass query and parsing, difficulty mapping, grouping, weather cells, soil survey query and parsing, terrain math, per-trail model run. No network calls. |
| `src/live.js` | Network side (`TrailLive`): fetch with timeouts, local-storage cache, trail index and Overpass fallback, the full search pipeline. |
| `src/template.html` | The page: styles, markup, chart, event handlers. |
| `build.js` | Inlines the four scripts into the template and writes `dist/index.html`. |
| `dist/index.html` | The built page. Commit it after `node build.js`. |
| `data/trails/` | Trail index written by the weekly GitHub Action. |
| `scripts/build_trail_index.js` | Turns `osmium` output into the trail index. |
| `scripts/add_elevation.py` | Adds elevation gain and slope elevations to the index from the Copernicus 90 m elevation model. Test: `python tests/test_add_elevation.py /tmp/out` (needs numpy and rasterio). |
| `tests/` | Node tests, browser tests, calibration script, and `fixtures/` (real responses; see `tests/fixtures/README.md`). |
| `docs/research-notes.md` | Research notes from the original chat: calibration, evidence and confidence levels. |
| `reference/paste-version-as-published.html` | The earlier paste-in version, for comparison. |
| `CLAUDE.md` | Brief for Claude Code sessions working on this repository. |

## Building and testing

Needs Node 18 or newer. No packages are needed for the page or the Node tests; the browser tests need Playwright (`npm i playwright`, then `npx playwright install chromium`).

```sh
node build.js                 # writes dist/index.html
node tests/test_et0.js        # FAO-56 check: ET0 3.87 to 3.88
node tests/test_logic.js      # verdict and calibration rows
node tests/tune.js            # calibration table
node tests/test_area.js       # zip, trails, weather, soil, terrain parsing and a full trail run, on real responses
node tests/browser_test.js    # page in Chromium with every request answered from fixtures, including outages
```

The browser tests check: a full automatic `?zip=` run; sorting and the Details button; the cache (a second search makes no requests); fallback from a busy Overpass server to the next; every service failing (clear messages, paste fallback opens and works); the trail index being used instead of Overpass when served next to the page; and a bad zip code.

## Hosting

The page needs no hosting service. The weather, soil, zip and terrain lookups go straight from your browser to the public sources, wherever the page itself is opened from.

**On your own computer (Mac):** double-click `start.command` in the repository folder. It starts a small web server that only this computer can reach (Python's built-in `http.server` on `127.0.0.1:8765`), then opens `http://localhost:8765/dist/index.html`. Leave the Terminal window open while you use the page, and close it to stop. Run `git pull` first to get the latest weekly trail list. The first time, macOS may ask you to confirm opening a downloaded script: right-click the file, choose Open, then Open again.

**Why not just double-click `dist/index.html`?** That works too, except for the weekly trail list: browsers do not let a page opened as a plain file read other files, so trails then come from the live Overpass servers, which are slower and often overloaded.

**GitHub Pages (optional, to use it from a phone or share it):** repository **Settings → Pages → Build and deployment → Deploy from a branch → `main` / root**. The page is then at `https://nightrider-2000.github.io/Trail_Mud_Model/dist/`. The page reads the trail list from `../data/trails/` (the `data/trails/` folder at the repository root), so the page and that folder must stay in the same relative places under any host.

## What was tested and what was not

Tested live on 2026-12-05 from a real browser (Chromium-based, page origin https://example.com), using the built page:

- Zippopotam.us, Open-Meteo forecast (single and multi-location), Open-Meteo elevation, USDA Soil Data Access (including the multi-point query), and SoilGrids all accepted cross-origin requests and returned the data the parsers expect. The detail view loaded live weather, soil survey, SoilGrids and terrain for DuPont with no manual steps.
- Overpass: worked twice early in the session (maps.mail.ru answered the 60-mile query in 15 s), then all four servers failed for the rest of the session (502 "at capacity", 504, and mirrors answering with database errors). The page's fallback and error messages behaved as designed, but a full live zip search through Overpass did not complete that day. That is why the trail index was added.

The trail index workflow ran successfully on GitHub on 2026-12-05 (33,126 ways in 76 tiles, 5.1 MB, for NC, SC, GA, TN, VA). A full live zip search for 28712 then ran in a real browser using that index: 91 trails, weather for 17 areas, soil survey texture for 90 of 91 trails, terrain for all 91, in about 15 seconds. Not yet tested: the page on GitHub Pages itself, and phones.

## Better trail sources

OpenStreetMap is the only free, keyless, browser-callable trail source found. Others, for comparison (source confidence medium; not tested):

- **Trailforks** has much better US coverage and ratings, but its API needs an approved app key and its terms restrict reuse, so it cannot be called from a public static page.
- **MTB Project** (onX) still answers its data API (`mtbproject.com/data/get-trails`), but on 2026-12-05 it rejected the one key tried ("Invalid Key") and a signed-in account showed no data key, so it appears closed to new users (answer confidence medium).
- **Collecting from either site with a signed-in account** was ruled out: Trailforks allows its data only through its API, limits signed-in downloads to single trails at 10 per hour, and lets only regional trail administrators export a region ([data policy](https://trailforks.com/about/data), [export help](https://help.trailforks.com/hc/en-us/articles/16601746281879-How-do-I-download-or-export-trail-data)); onX's terms ban scrapers and copying without written consent ([onX terms](https://www.onxmaps.com/terms-of-use)). Legitimate routes: apply for Trailforks API access, ask the local trail association (a Trailforks region administrator), add ratings to OpenStreetMap, or use your own rides (below).
- Land managers (state parks, the US Forest Service) publish trail maps, but not as a common machine-readable feed with difficulty ratings.

## Your own rides

`scripts/my_rides.py` turns MTB_DAQ ride recordings (the data logger's CSV files, default folder `~/Documents/MTB_DAQ`) into `data/my_rides.json`. `start.command` runs it each time it starts. Python standard library only; about 10 seconds the first time for 3.5 GB of recordings, then cached by file size and date.

- **What it reads:** `gps_lat`, `gps_lon` and `gps_hacc_m` from each CSV, one fix per second, skipping fixes worse than 15 m. Recordings that do not move (bench tests) or are under 0.3 miles are skipped.
- **Ride areas:** rides that start within 3 km of each other form one area. The area is named after the recording folder it came from (for example `DAQ_Recordings/Dupont`), otherwise "Ride area lat, lon". Each area stores the number of rides, the last ride date, the typical (median) and longest ride length, and the longest ride's track as a point every 100 m with 150 m cut from each end.
- **Your edits are kept:** type a `name`, a `rating` (0 white, 1 green, 2 blue, 3 black, 4 double black) and `notes` into `data/my_rides.json`; the next run keeps them for the same area (matched by its first start point).
- **On the page:** areas within the search distance appear at the top of the table with a ★ and the same dryness estimate as any trail (weather, rain gauge, soil survey and slope at the area's centre). Trail length is your typical ride. Elevation gain is measured along your longest ride's track with the Open-Meteo elevation service (Copernicus 90 m), not from the logger's GPS altitude: on the Conestee loop GPS altitude gave 570 to 2,030 ft per lap against 270 ft from the elevation model (which itself reads low on short climbs, so the truth is likely in between but much closer to the model; answer confidence medium). "Always show your ride areas" in the filters makes them ignore the rating, length and elevation filters (distance still applies).
- **Privacy:** `data/my_rides.json` and its cache are in `.gitignore` because this repository is public and the tracks show where and when you ride. The file only works when the page is served from your folder (`start.command`).
- **What your rides showed about coverage (2026-12-05):** matching four of your ride areas (DuPont, Croft, Lake Side, Saluda Confluence; the map servers timed out on the others) to OpenStreetMap found the trails mapped and named in every area (for example Mine Mountain, Laurel Ridge and Corn Mill Shoals at DuPont; Southside Loop at Croft), but only Croft's carried a difficulty rating. That is why most of them were missing from the rated-trail list: the gap is ratings, not missing trails.
- **Not included:** ratings and user ratings cannot come from your recordings; add your own rating in the file. Suspension, power and heart-rate channels are not used.

## License

Code: PolyForm Noncommercial 1.0.0, see `LICENSE.md`. OpenStreetMap data is © OpenStreetMap contributors under the Open Database License. Weather data by Open-Meteo (CC BY 4.0) and the US National Weather Service (public domain). Soil data from the USDA Natural Resources Conservation Service and ISRIC SoilGrids (CC BY 4.0).
