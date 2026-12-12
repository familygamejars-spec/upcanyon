# UpCanyon — Project Spec (read this before every task)

UpCanyon is a free, auto-updating website showing live Utah canyon, ski and freeway conditions on a 3D map. It runs with no server and almost no upkeep, and earns money later from ads and affiliate links.

- Name: **UpCanyon** (domain: goupcanyon.com). Use it in the site title, header, page titles ("Is Little Cottonwood Canyon Open? Road Conditions, Traction Law & Cams | UpCanyon"; worded like real Google searches, see site/src/lib/seo.ts), README and package name.
- Never use the phrase "God's Eye View" anywhere (it's trademarked). Our feature is the "3D Live Map".

---

## 1. Hard rules

1. Official APIs first. Use Playwright to scrape only where no API exists, and only after checking that site's robots.txt and Terms. If either forbids it, skip the source and log it in SOURCES.md.
2. Rate-limit every collector. UDOT allows **10 calls per 60 seconds**: stay at or under 1 call every 7 seconds, and fetch statewide data in as few calls as possible.
3. Send an identifying User-Agent with a contact email (placeholder: CONTACT_EMAIL env var).
4. Cache everything. If a collector fails, keep the last good data and show a "data may be stale" badge. Never publish an empty page.
5. Show attribution and "Updated X minutes ago" on every page and map layer.
6. No secrets in the repo. Keys come from env vars / GitHub Actions secrets: `UDOT_API_KEY`, `CESIUM_ION_TOKEN` (optional), `TOMTOM_API_KEY` (optional), `CONTACT_EMAIL`.
7. No tracking of visitors and no accounts. No license-plate-reader or surveillance layers.
8. Show a camera image only if that source's terms allow it; otherwise show a link card to the source.

## 2. Tech stack

- Site: Astro (static output) + TypeScript + Tailwind, in `/site`
- 3D map: CesiumJS. Default imagery Esri satellite + OpenStreetMap (keyless). Optional Google Photorealistic 3D Tiles through Cesium ion when `CESIUM_ION_TOKEN` is set (off by default).
- Collectors: Node + TypeScript in `/collectors`, `fetch` for APIs, `playwright` (Chromium) only for allowed scraping and for testing
- Data: JSON files in `/data`, committed to the repo
- Schedule: GitHub Actions cron
- Hosting: Cloudflare Pages (free), auto-deploys on push to `main`
- Tests: Playwright Test

## 3. Data sources

| Source | What | Key |
|---|---|---|
| NWS api.weather.gov | Forecasts, current conditions, alerts | None (User-Agent required) |
| NOAA nowCOAST | Radar, satellite clouds, lightning | None |
| NOAA GFS | Wind forecast | None |
| UDOT Traffic API (udottraffic.utah.gov/developers/doc) | Road conditions, cameras, mountain passes, events/alerts (crashes, closures, construction), snow plows, overhead signs, weather stations | `UDOT_API_KEY` |
| WFIGS / NIFC | Wildfire perimeters (summer) | None |
| USGS | Earthquakes, last 24h | None |
| TomTom | Live traffic flow speeds | Optional `TOMTOM_API_KEY` |
| avalanche.org (UAC, SNFAC, PAC, IPAC, BTAC) | Avalanche danger (added 2026-11-30, see SOURCES.md) | Terms unpublished; rating + link back only |
| Resort/trail webcams | Images | Only with owner permission (see data/webcams.json) |

Record every source, its terms and its rate limit in SOURCES.md.

## 4. Repo structure

```
/
├── CLAUDE.md
├── SOURCES.md
├── README.md
├── collectors/
│   ├── lib/http.ts        # rate limit, retries, User-Agent
│   ├── lib/store.ts       # read/write /data, keep last-good copy
│   ├── nws-weather.ts
│   ├── udot.ts            # roads, cams, passes, events, plows, signs, stations
│   ├── extras.ts          # nowCOAST, GFS wind, WFIGS, USGS, TomTom (if key)
│   └── run-all.ts         # runs all; exit non-zero only if ALL fail
├── data/
│   ├── locations.json     # hand-edited: slug, name, type (canyon/resort/freeway), lat/lon, route IDs, intro, FAQ
│   ├── traction-rules.json
│   ├── webcams.json
│   └── (generated JSON)
├── site/
│   ├── src/pages/index.astro            # 3D Live Map + plain-text status summary
│   ├── src/pages/[slug].astro           # one page per canyon/resort/freeway segment
│   ├── src/pages/traction-checker.astro
│   ├── src/pages/incidents.astro
│   ├── src/pages/cams.astro
│   ├── src/pages/privacy.astro, disclosure.astro, sources.astro
│   └── src/components/ (Map, LayerToggles, StatusCard, TractionChecker, AdSlot, AffiliateBox)
├── scripts/add-webcam.ts
├── tests/*.spec.ts
└── .github/workflows/collect.yml, test.yml
```

## 5. Locations (start with these; easy to add more)

Canyons/resorts: Little Cottonwood (Alta, Snowbird), Big Cottonwood (Brighton, Solitude), Parleys / I-80 to Park City, Park City (Park City Mountain, Deer Valley), Provo Canyon (Sundance), Ogden Valley (Snowbasin, Powder Mountain, Nordic Valley).

Freeways: I-15 Nephi to Brigham City (split into segments: Nephi–Spanish Fork, Utah County, Point of the Mountain, Salt Lake County, Davis County, Weber County), I-80, I-215, I-84, US-89, US-6, SR-201.

## 6. Features

### A. Location pages (SEO: this is where Google traffic comes from)
- Current conditions, 7-day forecast, NWS alerts, road status, traction law status, nearby cams, latest incidents, "last plowed X minutes ago"
- Unique title + meta description, H1, hand-written intro, FAQ section (e.g. "Do I need chains for Little Cottonwood?"), Schema.org JSON-LD (WebPage + Place)
- sitemap.xml and robots.txt generated at build

### B. 3D Live Map (home page)
- Opens tilted over the Wasatch Front and Park City. Mobile-first, layer toggles in a bottom sheet.
- Two presets in the top bar: **Ski & Snow** and **Roads & Traffic**. Each turns on its own layers; any layer can still be toggled.
- Layers:
  1. Canyon/resort pins colored by road status: green open/clear, yellow traction law, red closed; forecast snow on each pin
  2. Animated radar (past 2 hours)
  3. Forecast snowfall shading 24/48/72h
  4. NWS warnings/advisories as outlined zones
  5. Traffic cameras (freeway + canyon); tap to see image or link card plus last updated
  6. Snow plows with a fading 1-hour trail (store positions in data/udot/plow-history.json, keep 60 minutes)
  7. Incidents: crashes, closures, construction, with icons by type and "reported X min ago"
  8. Overhead sign messages
  9. Traffic flow speeds (only if TomTom key)
  10. Wind, lightning, fire perimeters, earthquakes
  11. Webcams/trail cams (from data/webcams.json)
- Tap any pin: side panel with conditions + "Full details" link to its page
- **Storm mode:** when a winter storm warning is active, the map opens zoomed to the canyons with radar and plows on
- Under the map: a plain-text status summary of every canyon and freeway segment so Google can read it

### C. Traction / chain checker (`/traction-checker` + widget on each canyon page)
- User picks: drive (2WD/AWD/4WD), tires (all-season or M+S, 3-peak mountain snowflake (3PMSF), other), carries chains/snow socks (yes/no), route
- Shows whether the traction law is in effect on that route now (from UDOT), and whether their setup meets it, in plain words
- Rules live in `data/traction-rules.json`, each with a source link. Base them on UDOT's traction law page (https://wasatchback.udot.utah.gov/traction-law/) and Utah rule R920-6. Quote exact wording in comments. List anything uncertain for the owner to verify.
- Always show: "Requirements can change during storms. Check UDOT Traffic or the UDOT Cottonwood Canyons accounts before you go," with links
- Runs entirely in the browser

### D. Incidents page
- Latest crashes and closures statewide (from UDOT events/alerts), newest first, filter by freeway/canyon
- Official data only. No user-submitted reports for now.

### E. Cams page
- All cams from UDOT plus `data/webcams.json` (name, lat/lon, image or embed URL, source, source link, permission: allowed / link-only / pending)
- Image only when permission = allowed; otherwise a link card
- `scripts/add-webcam.ts` to add a camera (including the owner's own cameras later)

### F. Money hooks (build slots now, fill later)
- `AdSlot` renders nothing until `PUBLIC_ADS_ENABLED=true`
- `AffiliateBox` from `data/affiliates.json` (gear, rentals, lodging, traction devices); links get `rel="sponsored nofollow"`; disclosure page required
- Email signup placeholder for a "powder day / storm alert" newsletter
- /privacy and /disclosure pages

### G. Passes & tickets
- `data/passes.json`: each pass (Ikon, Ikon Base, Epic, Epic Local, Ski Utah Gold, Ski Utah Yeti, Ski Utah Passport for 4th–6th graders, Indy, Power Pass, Salt Lake Ski Super Pass, resort day tickets) with: Utah resorts covered, blackout notes, official purchase URL, source link, "last verified" date. Mark anything unverified.
- Each resort page: a "Which passes work here?" box with buttons to official purchase pages (new tab).
- `/passes` page: comparison table of every pass vs. every Utah resort, plus a short "which pass fits me" helper (days per season, which resorts, kids in 4th–6th grade).
- Always show: "Prices and coverage change every season. Check the official site before buying," with the last-verified date.
- Official pass links are plain links (no affiliate). Affiliate links only through AffiliateBox, with rel="sponsored nofollow" and the disclosure.

## 7. Portability rules (so this can move to a home server later)
- Anything that runs on a server (collectors, later the live relay and alerts) must also run in Docker with a `docker-compose.yml`. No installing things directly on the host.
- All config and secrets in `.env` (commit `.env.example` only). Nothing hard-coded to one machine, path or IP.
- Collectors must run the same way from GitHub Actions, from `docker compose run collectors`, or from a cron container.
- Images must work on x86_64 and arm64.
- Any future database: nightly dump to one backup file; restore steps in the README.
- Expose home services only through Cloudflare Tunnel; never require open router ports.
- README has a "Move to a new server" section.

## 7b. Phase 2 (later, NOT now): home server
Plan the code so these can be added without rewrites: a live relay that polls UDOT every 1–2 minutes and pushes updates to the site; ntfy push alerts (traction law on, canyon closed, I-15 crash, big snow overnight); PostgreSQL + PostGIS history of plows, closures, crashes and snow for stats and predictions. The public site stays on Cloudflare Pages and must keep working on last-good data if the home server is offline.

## 8. Schedule

- `collect.yml`: every 10 minutes for UDOT (roads, events, plows, cams), every 30 minutes for weather and extras. Commit `/data` only if it changed (`data: refresh <timestamp>`), which triggers the Cloudflare deploy.
- `test.yml`: on push, build the site and run Playwright tests. If tests fail, open a GitHub issue automatically.

## 9. Playwright tests (required)

- Every location page renders, has a title, H1, "Updated" timestamp and attribution; no broken internal links
- Map loads on desktop and phone viewports (375x812); presets switch layers; tapping a pin opens the side panel
- Traction checker: test every combination of options against traction-rules.json
- Stale-data badge appears when data is older than its threshold (use a fixture)
- No console errors on the home page
- Every pass link returns 200 and every resort page shows its pass box
- Save screenshots of the home page (desktop + phone) and 2 location pages to `tests/screenshots/` for review

## 10. Build order (one step per task; stop and summarize after each)

1. Scaffold repo, `locations.json` (canyons first), lib/http + lib/store, `nws-weather.ts`, location pages, home page placeholder. Run locally and show it works. README with Cloudflare Pages setup steps for the owner to click through.
2. `collect.yml` schedule + `test.yml` with basic Playwright tests.
3. `udot.ts` (roads, passes, events, plows, cams, signs). Record UDOT camera image terms in SOURCES.md.
4. 3D Live Map with presets and layers 1–8, plow trails, storm mode, plain-text summary.
5. Traction checker.
6. Freeway segments, incidents page, cams page + webcams.json + add-webcam script.
7. Extra layers (wind, lightning, fire, quakes, optional TomTom).
8. SEO (FAQ, JSON-LD, sitemap), passes & tickets, money hooks, privacy/disclosure/sources pages. Docker setup per the portability rules.
9. Full Playwright test suite + screenshots. Lighthouse performance ≥ 85 on mobile for location pages.

## 11. Definition of done for v1

- All canyon and freeway pages live on Cloudflare Pages
- Data refreshes on schedule for 7 days straight with no manual fixes
- Playwright tests pass on every deploy
- Submitted to Google Search Console with the sitemap
