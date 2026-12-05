# Test fixtures

Real responses captured on 2026-12-05 (about 16:20 to 16:35 UTC) by running `fetch()` in a real browser (Chromium-based, page origin https://example.com), so they also confirm that each service accepts cross-origin requests from a web page.

| File | Service | Request | Notes |
|---|---|---|---|
| `zippopotam_28712.json` | Zippopotam.us | `GET https://api.zippopotam.us/us/28712` | Complete response. |
| `openmeteo_two_locations.json` | Open-Meteo forecast | daily variables used by the page, `past_days=7&forecast_days=7`, two locations (DuPont 35.2,-82.6 and Paris Mountain 34.99,-82.41) in one call | Complete response. With more than one location the service returns a JSON array. All seven daily variable names exist as named. |
| `elevation_dupont_cross.json` | Open-Meteo elevation | 5 points: center, north, east, south, west, about 100 m apart around 35.2,-82.6 | Complete response. |
| `sda_three_points.json` | USDA Soil Data Access | POST, the dominant-component top-horizon query from `TrailArea.sdaQuery` for 3 points | Complete response. |
| `soilgrids_dupont.json` | ISRIC SoilGrids | sand, silt, clay, 0-5 cm, mean, at 35.2,-82.6 | Complete response. |
| `overpass_subset_brevard.json` | OpenStreetMap via Overpass (maps.mail.ru mirror) | `out tags center` for ways with `mtb:scale:imba` or `mtb:scale` within 60 miles of Brevard | **Subset.** The full response had 235 ways (84 KB). This file keeps 29 of them, unchanged except that tags not used by the page were dropped and coordinates rounded to 5 decimals. Chosen to cover: both rating tags, both together, `bicycle=no` footways, unnamed ways, gravel forest roads, ratings 0 to 4. |
| `overpass_502.txt`, `overpass_busy_error.html` | Overpass | same query | Real error bodies seen that day: overpass-api.de answered 502 "at capacity"; the kumi.systems and private.coffee mirrors answered HTTP 200 with an HTML error page, which is why the page checks that the body is JSON before trusting a 200. Trimmed to the error text. |
| `overpass_geom_synthetic.json` | **Synthetic**, not captured | Hand-written in the documented Overpass `out geom` shape to test trail-length math, because no Overpass server answered on the afternoon of 2026-12-05. Replace with a real capture when the servers are up. |
