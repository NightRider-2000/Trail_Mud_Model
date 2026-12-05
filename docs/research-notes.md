# DuPont wet-trail damage model: research notes (written 2026-12-05)

> Second session (2026-12-05): live fetches are now built in. Open-Meteo, Soil Data Access, SoilGrids and the elevation service were confirmed to accept browser requests, and the Open-Meteo daily variable names were confirmed against a real response. See README.md "What was tested and what was not".

Copied from the Random Bike Stuff project doc. Everything here was written by Claude in a chat session on 2026-12-05. Source confidence is stated per item; most of it is medium-low because the underlying wait-time rules are trail-club and forum folklore, not measurements.

Question that started it: can Sam ride DuPont State Recreational Forest within 12 hours of 1.2 in of rain, including Big Rock.

## Short answers
- Within 12 hours of 1.2 in: no. Every method puts the earliest low-damage time at a day or more for sandy granitic tread. Confidence in "no": high. Confidence in the exact hour: low.
- DuPont's official closures trigger on big events (about 5 to 6 in, flooding, snowmelt, rain plus freeze and thaw), not at 1.2 in. Gravel roads stay open. Not being closed does not mean the tread is safe from rutting.
- Big Rock is bare granite, so rutting is not the main issue. It sheds water in hours, but moss, lichen and frost make it slick. No source found quantifies that. Confidence: low.

## Dec 5 2026 forecast run
Source: National Weather Service forecast page for 2 miles NE of DuPont Forest NC, issued 5:09 AM Dec 5. Highs and lows are theirs: Sat high 71, Sun 64, Mon 64, Tue 54, Wed 51, Thu 51, Fri 50; lows 50 (Sat night), 55 (Sun night), 37, 36, 36, 28 (Thu night). Sunday rain: 0.25 to 0.5 in by day plus 0.75 to 1 in at night (1.25 in total used). Wed and Thu show 30 to 50% chances with no amounts (treated as dry). The 1.2 in ending 6 AM Sat is Sam's premise, not a measurement. Saturday morning low, cloud, humidity and wind were assumptions.
- Rule-of-thumb window for the combined 2.45 in: Wed 12/9 about 5 PM to Sat 12/12 about 4 AM (24 to 48 h per inch, counted from the end of Sunday night's rain).
- Model: dry enough by Wed 12/9 9 AM on a sunny open ridge; not until Fri 12/11 1 PM under mixed tree cover. Confidence: low. The model runs slow in winter.
- Thursday night low of 28 F is close to the model's freeze threshold; a frozen morning would be ridable only before it thaws.

## Model design
- Five soil layers (25, 25, 50, 100, 200 mm), hourly steps. Drainage K = Ksat * Se^n (Clapp-Hornberger), Ksat from Rawls texture means (PNNL table).
- Evaporation: FAO-56 Penman-Monteith daily ET0, spread over daylight hours, with Claude's own canopy, wind-shelter and slope-direction multipliers. Code reproduces FAO Example 18 (3.88 mm/day) to within 0.01.
- Risk index 0 to 1 from relative saturation of the top 5 cm and top 20 cm. Low risk is below 0.25 for three hours.
- Freeze/thaw state machine: frozen surface and base is ridable, thaw over a frozen base sets risk to 1 and holds it for 18 hours. These parameters are Claude's choices, not from a source.
- Fitted settings: tread conductivity factor 0.25, field-capacity conductivity 0.0005 mm/h, skin weight 0.8. Fitted against nine rule-of-thumb targets (five trace to a stated guideline; four are Claude's interpolations), so agreement is a fit, not a test.

## Calibration (hours after rain ends: rule vs model)
| Case | Rule | Model |
|---|---|---|
| Sandy loam, summer, 0.5 in | 24 | 28 |
| Loamy sand, summer, 0.5 in | 24 | 26 |
| Sandy loam, summer, 1 in | 36 | 38 |
| Sandy loam, winter, 1 in | 48 | 74 |
| Sandy loam, winter, 0.5 in | 36 | 72 |
| Loam, summer, 0.5 in | 36 | 44 |
| Clay loam, summer, 0.5 in | 48 | 27 |
| Clay, summer, 0.5 in | 60 | 21 |
| Sandy loam, summer, 3 in | 72 | 38 |

Typical miss: a factor of about 1.6. Known failures: winter drying runs 1.5 to 2 times too slow, clay dries far too fast, and any rain above about 1 in gives the same answer.

## Connecting the app to public data (what was found and what was not)
- A page published as a Claude artifact cannot call other websites (browser security policy). So the published version has a link-and-paste import. A normal web page outside that sandbox is not under that limit, which is the point of the standalone version.
- Weather: the Open-Meteo daily forecast URL (with 2 past days) fills the day table. NOT tested against a live response: Open-Meteo was blocked to Claude's fetch tool by its robots rules, so the import was tested on a sample written in their documented format. If a variable name is wrong, the app fills defaults and says which.
- National Weather Service API (api.weather.gov) was also blocked to Claude's fetch tool. The public forecast page (forecast.weather.gov/MapClick.php?lat=..&lon=..) was readable and is what the Dec 5 run uses. Its place-name lines were unreliable when summarized.
- Soil: SoilGrids (ISRIC, 250 m worldwide model) point query returns sand, silt, clay. For DuPont (35.2, -82.6) at 0 to 5 cm: sand 46%, clay 29%, so sandy clay loam. The county soil survey (series Evard, Edneyville, Ashe) says sandy loam, and it is the better source. The app shows both and does not switch automatically.
- USDA soil survey point lookup (Soil Data Access) needs a POST request, which Claude's tools could not send. The published app links the Web Soil Survey map for a manual check.
- Trail list: no public trail list was reachable (OpenStreetMap geocoding blocked to the fetch tool; the Open-Meteo place search returned nothing for DuPont). The app has five starter networks with approximate coordinates (DuPont, Bent Creek, Pisgah Ranger District, Paris Mountain, Croft). Only DuPont's soil is sourced; the others are assumptions. Weather grids are several kilometers wide, so trails inside one network get the same weather.
- Open-Meteo also publishes model soil moisture by depth (hourly). It is a weather-model value for natural soil, not trail tread. Not used yet.

## Other tools (read 2026-12-05, vendor descriptions only)
Can I Ride, Loam, Loamcast and a DIY trail sensor repository (https://github.com/eddietheengineer/mtbtrailsensor, not confirmed to load). None publishes its model or accuracy numbers; Loam and Loamcast are 2026 apps from solo developers; none says whether AI was used to build it. This app differs mainly by being open about its equations and misses, and weaker on live data and coverage.

## Evidence and confidence
- Wait-time rules (24 h summer, 48 h winter; a day per inch; 24 to 48 h per inch; 48 h per inch for non-granitic soil): trail club and forum guidance, medium-low.
- Sand about a day, clay 2 to 3 days, for 0.5 in: trail-building writing, low-medium.
- About 25% volumetric moisture as the traction optimum (attributed to Gallo): not traced to a measurement, low-medium.
- Soil hydraulic tables and FAO-56: high for the numbers, medium for transfer to compacted trail tread.
- FAO-56 Table 19 (evaporation depth limits): not retrieved; recalled mid-range values. Not verified.
- Gap: no study measuring rut depth against rainfall and soil moisture on mountain-bike trails, and no DuPont wetness data.

## Next step if more accuracy is wanted
Put a soil-moisture probe (about 5 to 10 cm deep) in a DuPont-type tread and log it against rain. That would replace the rule-of-thumb calibration with data.
