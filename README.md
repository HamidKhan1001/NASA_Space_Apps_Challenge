# KP Open Farm Atlas

The first public map of **what grows where in Khyber Pakhtunkhwa, which land is irrigated, and whether each union council's crops got enough water in the last ten days.** Built from free satellite data for the 2026 NASA Space Apps Challenge (Peshawar). It updates itself every Monday.

**Live site:** _GitHub Pages URL goes here after the first deploy (Settings → Pages → Source: GitHub Actions)._

![Validate data](https://github.com/HamidKhan1001/NASA_Space_Apps_Challenge/actions/workflows/validate-data.yml/badge.svg) ![Update data](https://github.com/HamidKhan1001/NASA_Space_Apps_Challenge/actions/workflows/update-data.yml/badge.svg)

## What it shows
1. **Province:** 31 districts coloured green, amber or red by water balance for the latest ten-day period, with a chart of how the whole province moved across the last six. Press play to animate them. Switch between a plain map, satellite imagery and terrain, and zoom in to reveal every union council. English, Urdu, Pashto.
2. **District:** its tehsils (shown as union councils in the data contract until real UC polygons are sourced), coloured by status or shaded by hectares, with a searchable list sorted driest first and an arrow showing which way each unit moved.
3. **Union council:** hectares, the deficit in millimetres, a six-dekad chart of crop water use against rainfall, CSV and GeoJSON download, sources and dates.
4. **Guide:** a built-in tutorial at `/guide.html` in all three languages that explains the colours, the five steps, the vocabulary and the limits.
5. **Methods and validation:** what each dataset is, how the traffic light is computed, and our cropped-area numbers against the 2024 Agricultural Census, including where they disagree.
6. **KP AI (Vercel only):** an “Ask KP AI” drawer explains the same Atlas data in English, Urdu or Pashto, using the selected district or tehsil as context. It is assistant-only: no forecasting, yield prediction or farm-level claims. On GitHub Pages it shows an explicit unavailable state.

Deficit = water demand − rainfall (NASA POWER), per ten days. Green ≤ 0 mm, amber ≤ 30 mm, red > 30 mm. The reasoning is in [docs/thresholds.md](docs/thresholds.md).

**What the numbers are today (the site shows the same on every panel, from `data/meta.json`):**

| Input | Live build, no credentials | With Earth Engine credentials |
|---|---|---|
| Water demand | FAO-56 Penman-Monteith **reference** ET0 from NASA POWER weather. It is what a well-watered grass would use, not what crops actually used. | FAO WaPOR v3 **actual** evapotranspiration |
| Land the signal applies to | ESA WorldCover 2021 **cropland** (all cropland, any crop, irrigated or not) | ESA WorldCereal 2021 irrigated winter cereals |
| Wheat, maize, irrigated hectares | Not connected, shown as unavailable | Connected |

**Is this dekad unusual? (context, not a status.)** Every dekad also carries a percentile against the *same* dekad in 2001–2025, computed with the same method at the same point from 25 years of NASA POWER (`pipeline/build_baseline.py`, committed as `pipeline/baseline/dekad_deficit.json`). It never changes the traffic light, and it is only shown when the baseline method matches the live method. It exists because a fixed 30 mm rule marks places red that are simply having a normal dry season: in the 1–10 Nov 2026 dekad, all 5 red districts sit below the 90th percentile (ordinary for the time of year).

## What it does not claim
It says "this union council, as a whole, lost more water than it received in the last ten days". It does not say "your farm is dry", it does not forecast, and it does not estimate yield. One satellite pixel holds several 2-acre farms.

## Repository layout
```
site/       static website: index.html, methods.html, strings.json, css/, js/   (Person 2)
            js/services/ai-service.js and js/components/ai-assistant.js use the AI endpoint
data/       the data contract: meta.json, districts.geojson, ucs/, series/, validation.csv   (pipeline + Action)
api/ai/     Vercel Node function for KP AI: chat.js, grounding.js, gemini.js, contract.json
pipeline/   Python + Earth Engine scripts that produce /data   (Persons 1 and 3)
docs/       methods, thresholds, sources, data contract, AI assistant   (Person 4)
pitch/      storyboard, checklist, Q&A   (Person 5)
.github/    weekly data update, contract validation, Pages deploy
vercel.json Vercel build/output settings and AI function file inclusion (repository root)
```

## Run it locally
```
pip install -r pipeline/requirements.txt
python3 pipeline/prepare_boundaries.py
python3 pipeline/fetch_power.py --days 75          # NASA POWER, about 150 calls, cached
python3 pipeline/build_series.py                   # adds WaPOR ET when EE_SERVICE_ACCOUNT_KEY is set
python3 pipeline/validate_data.py
./scripts/serve.sh                                 # http://localhost:8000
```
Without Earth Engine credentials and `pipeline/worldcereal_stats.csv`, evapotranspiration and hectares are clearly flagged placeholders and the site shows a **DEMO DATA** badge. Rainfall and boundaries are real from the first run. See [pipeline/README.md](pipeline/README.md).

For local KP AI work, copy `.env.example` to `.env.local`, add a server-side key, and run `vercel dev` with the project Root Directory at the repository root. The mocked tests need no key. Do not commit `.env.local` or a real value.

## Deploy

The Atlas is static and has no database. The pipeline commits data, the build assembles `_site`, and a scheduled job keeps the data current.

```
NASA POWER + ESA data  ->  weekly job  ->  /data/*.json  ->  static site
                                                        ->  Vercel AI function (grounding only)
```

**GitHub Pages** remains the static host. Settings, then Pages, source GitHub Actions. `deploy-pages.yml` runs `./scripts/build-site.sh` and publishes on every push to `main`. Any other static host works the same way: build with that script, serve `_site`. GitHub Pages has no Node runtime, so KP AI is unavailable there and the drawer says so; the map, charts, language switcher and downloads work normally.

**Vercel** deploys the same repository from its root. `vercel.json` sets the Framework Preset to Other, runs `npm run build`, serves `_site`, and includes the committed `data/` files needed by `api/ai/chat.js`. The Vercel Root Directory must stay at the repository root; that is a dashboard setting and was not changed here. Set `GEMINI_API_KEY` as a runtime Secret (plus optional `GEMINI_MODEL`, `AI_ALLOWED_ORIGINS`, `AI_RATE_LIMIT` and `AI_RATE_WINDOW_MS`) and redeploy. Configuration steps, security boundaries and limitations are in [docs/ai-assistant.md](docs/ai-assistant.md). No real key was set and no deployment was made during Phase 3.

**The data** is what a backend would otherwise do. `update-data.yml` re-runs the pipeline every Monday at 03:00 UTC, or on demand from the Actions tab, and commits `data: dekad YYYY-MM-DD`. That commit triggers a fresh deploy, so the map updates itself.

To switch it on: Actions tab, enable workflows, select **Update data (weekly)**, then **Run workflow**. Let it go green once by hand before relying on the schedule.

## Data sources and licences
ESA WorldCereal 2021 (CC BY 4.0) · FAO WaPOR v3 (CC BY 4.0) · NASA POWER (public domain) · geoBoundaries (public domain / CC BY). Details and known weaknesses in [docs/sources.md](docs/sources.md). Code is MIT; data files carry attribution to ESA, FAO and NASA.

## Honesty rules
No screen says farm, forecast, predict, warning, drought or shortage. Every panel shows its sources and generation time. Placeholder values are labelled as such. A bad validation result is shown, not hidden. KP AI follows the same rules: it explains administrative-area data only, never invents missing values, and does not claim live model success until an authorised real request succeeds.

## Contributing
Five first issues are listed in [CONTRIBUTING.md](CONTRIBUTING.md). Start with the data contract in [docs/data-contract.md](docs/data-contract.md).
