# Data sources

Every source UpCanyon uses, its terms, its rate limit, and how we credit it.
Add a row before adding a collector. If a source's robots.txt or terms forbid
our use, list it under "Skipped" with the reason and don't use it.

## In use

### National Weather Service API (api.weather.gov)
- **Used for:** 7-day forecast, hourly forecast, nearest station observation, active alerts,
  gridded snowfall forecast (24/48/72 h totals on each map pin, from `/gridpoints`), and every
  active Utah alert with its zone outline for the map (`data/nws/alerts-ut.json`; zone outlines
  are simplified and cached in `data/nws/zones.json`, fetched once per new zone).
- **Collector:** `collectors/nws-weather.ts`, every 30 minutes (GitHub Actions `collect.yml` runs every
  10 minutes and `collectors/run-all.ts` skips weather until it's due).
- **Key:** none. NWS requires an identifying `User-Agent` with contact info. We send
  `UpCanyon/0.1 (+https://goupcanyon.com; $CONTACT_EMAIL)`.
- **Terms:** NWS data is a US government work and in the public domain. NWS asks for
  attribution and says not to imply endorsement. Docs: https://www.weather.gov/documentation/services-web-api
- **Rate limit:** not published; NWS says "reasonable" use and may return 429 for abuse.
  We make 1 call per second at most (`collectors/lib/http.ts`), back off on 429/5xx, and
  cache `/points` lookups in `data/nws/points.json`. About 40 calls per run.
- **Credit:** "Source: National Weather Service" with a link to that spot's NWS forecast, on every page.
- **Caveat:** NWS has no observation stations inside most canyons. A station only counts as
  "conditions here" if it's within 10 km and 400 m of elevation of the location. Otherwise the
  page shows the NWS hourly forecast for that exact point, labelled "Estimated".

### UDOT Traffic API (udottraffic.utah.gov)
- **Used for:** road conditions per segment, mountain pass station readings, traffic events
  (crashes, closures, roadwork), alerts, snow plow positions, overhead sign messages, traffic
  cameras, road weather stations.
- **Collector:** `collectors/udot.ts`. Every 10 minutes: road conditions, passes, events, alerts,
  plows, signs (6 calls). Hourly: cameras, weather stations (+2 calls).
- **Key:** free developer key (`UDOT_API_KEY`), requested 2026-11-29 from a UDOT Traffic account
  named "UpCanyon" (familygamejars+upcanyon@gmail.com). Docs: https://udottraffic.utah.gov/developers/doc
- **Rate limit:** UDOT: "Throttling is enabled. Ten calls every 60 seconds." We space calls to this
  host 7 seconds apart (`collectors/lib/http.ts`), so at most ~8.5 calls a minute, and each endpoint
  returns the whole state in one call. A full run takes under a minute.
- **Terms:** UDOT's disclaimer (https://udottraffic.utah.gov/about/disclaimer, read 2026-11-29) says
  traveler information is a public service, published automatically, accuracy and timeliness not
  guaranteed, the site is monitored Mon–Fri 7 am–6 pm, and users rely on it at their own risk. No
  separate API terms of use were published on the developer page. robots.txt disallows `/my511/`,
  `/map/map*/`, `/list/getdata/` and `/eventdetails/`; we use none of those (API only, no scraping).
- **Camera images (hard rule 8): allowed, per the owner (2026-11-29).** The owner confirmed UDOT
  allows its camera images to be shown, and that UDOT deliberately publishes low-frame-rate still
  images so they can't be used for tracking. UDOT's developer page, disclaimer and FAQ don't state
  this in writing, so if UDOT ever asks, this is the basis. How we show them:
  - Load the image straight from UDOT's URL (`views[].url`) each time; never copy, store or archive
    camera images in this repo or anywhere else.
  - Still images only, as UDOT serves them. No timelapses, no recording, no stitching cameras
    together to follow vehicles (hard rule 7).
  - Every camera image is credited "UDOT Traffic" with a link back, plus its "last updated" time.
  - If a camera's status isn't "Enabled", show a link card instead of an image.
- **Credit:** "Source: UDOT Traffic" with a link and UDOT's accuracy disclaimer, on every page and
  section that shows UDOT data.
- **What we store** (`data/udot/`): trimmed fields only. Times are converted from Unix to ISO.
  Overhead signs that only show travel times, a speed limit or NO_MESSAGE are dropped (they change
  every few minutes and say nothing about conditions). UDOT's per-item `LastUpdated` is not stored
  for events and signs because it ticks every minute even when nothing changed.
- **Things the owner should verify during the first storms** (`classifyRoad()` in `collectors/udot.ts`):
  - On 2026-11-29 every segment's `Restriction` was `"none"`, so we haven't seen the real wording UDOT
    uses for the traction law, chain restrictions or closures. We guess: text containing "clos" =
    closed; "traction", "chain", "4WD/AWD", "snow tire" = traction law; anything else = caution.
    Check a few pages against UDOT Traffic when the traction law is on.
  - Road conditions seen so far: Dry, wet, patchy snow. Anything with snow/ice/slush is shown as
    "Use caution".
  - A full-closure *incident* within a location's radius marks the whole location Closed.
  - Pass station readings are only shown if UDOT's weather-station feed says the station reported in
    the last 3 hours (one station, "Alta – Base", was last updated in January 2026).
  - UDOT's Cottonwood Canyons accounts and the Little Cottonwood "interlodge" status are not in the
    API; the pages link to UDOT Traffic instead.

### Resort webcams (data/webcams.json)
- **Used for:** "Resort cams" cards on location pages (lift lines, snow stakes, base areas, parking).
- **Permission (hard rule 8):** every resort cam starts as `link-only`: a card that links to the
  resort's own official cam page. We don't copy, frame or embed resort images. To show one on our
  page, the owner asks the resort; if they agree, set `permission: "allowed"` and record who agreed and
  when in `permissionNote`.
- **Official pages linked (checked 2026-11-29):** Snowbird, Alta, Brighton, Solitude, Park City
  Mountain, Deer Valley, Sundance, Snowbasin, Powder Mountain.
- **Missing:** Nordic Valley (its site returned "Database Error" on 2026-11-29; add it when it's back).
- **YouTube live cams (2026-11-30): 50 streams** from resort channels' Live tabs: Brighton, Solitude,
  Deer Valley (+ Stein Eriksen Lodge), Brundage, Tamarack, Schweitzer, Pebble Creek, Kelly Canyon,
  Pomerelle (hosted by ATC Communications) and Grand Targhee (hosted by See Jackson Hole). Basis:
  YouTube's Terms allow showing a video through YouTube's embedded player when the owner leaves
  embedding on; each was checked with YouTube's oEmbed endpoint (200 = embeddable, 401 = off).
  Played click-to-load from youtube-nocookie.com, never copied. No YouTube streams found for Snowbird,
  Alta, Park City Mountain, Sundance, Snowbasin, Powder Mountain, Nordic Valley, Sun Valley, Bogus
  Basin, Silver Mountain, Lookout Pass, Magic Mountain or Soldier Mountain.
  **Upkeep:** a stream's video ID changes if the resort ends and restarts it; YouTube then shows
  "video unavailable". Re-check each channel's Live tab at the start of each season.
- The owner's own GoPro videos, uploaded to YouTube. Same click-to-load, no-cookie player.

### Ski resorts (data/resorts.json)

- Base-area coordinates: OpenStreetMap Nominatim search (one request per second, our User-Agent),
  2026-11-29 (Utah) and 2026-11-30 (Idaho). Approximate ones say so in `coordNote`.
- Websites: each resort's official site; every link was checked to load on the day it was added.
- Lift hours: not published yet. They come only from each resort's own site, with the source URL and
  the date checked; until then the map links to the resort's site.

### Idaho

- Weather, snow totals and alerts: the same NWS API as Utah (it covers Idaho). The statewide alert
  request is now `area=UT,ID` (one call).
- Radar and snowfall shading: the same NOAA images, now one Utah + Idaho image per frame
  (1408x2048), so visitors' browsers make the same number of requests as before.
- Road conditions, incidents, cameras: **Idaho 511 API** (511.idaho.gov/developers/doc), key
  `IDAHO_511_API_KEY` (account: familygamejars+upcanyon, approved 2026-11-30). Same platform as UDOT:
  "Ten calls every 60 seconds". We make 2 calls every 10 minutes (`winterroads`, `event`) plus
  `cameras` hourly, 7 s apart (collectors/idaho.ts). Credit and a link to Idaho 511 on every page and
  map panel that shows it.
- Idaho road status reading (`classifyIdahoRoad`): "Overall Status" Dry/Wet = open; Icy Patches,
  Slush, snow = caution; chain/traction wording in "Special Conditions" = traction law; closed =
  closed. Hazard notes (Animals on Roadway, Rock Fall) are shown but don't change the color.
  **Verify the chain/closure wording during the first Idaho storm.**
- **Idaho camera images: shown, per the owner (2026-11-30).** Idaho 511 publishes no terms about
  showing its camera images elsewhere, either allowing or forbidding it (checked the developer docs
  and site, 2026-11-30). The owner chose to show them the same way as UDOT's: loaded straight from
  511.idaho.gov (never stored), credited "Idaho 511" with a link back. Written permission to be requested
  from ITD (itdCommunication@itd.idaho.gov); update this line with the date sent and the answer. **If ITD says no, set `idaho.images` to `false` in
  `data/camera-permissions.json`** and every Idaho camera goes back to a link card on the next deploy.
- Idaho has its own chain law page on 511.idaho.gov ("Chain Law"); the traction checker is Utah only.

## Traction law rules (data/traction-rules.json)

- **Used for:** the traction / chain checker (`/traction-checker` and the widget on each canyon
  page). Rules are hand-entered, with UDOT's exact wording in each `quote` field.
- **Sources:** UDOT's traction law pages for the
  [Cottonwood Canyons](https://cottonwoodcanyons.udot.utah.gov/traction-law/) (Class 3) and the
  [Wasatch Back](https://wasatchback.udot.utah.gov/traction-law/) (Classes 1 and 2), read
  2026-11-29. Public information from a state agency; we quote short passages with links.
- **Not read:** Utah Administrative Code R920-6 itself. adminrules.utah.gov is a JavaScript app
  that wouldn't render for us. Everything in the rules file is UDOT's own summary of R920-6.
- **Owner to verify** (also listed in the file's `uncertain` array):
  1. Compare the rules file against R920-6.
  2. Class 2 has no tread-depth minimum on UDOT's page; the checker doesn't ask about tread there.
  3. Which class applies on US-189 Provo Canyon, SR-39 Ogden Canyon and SR-167 Trappers Loop
     (not on UDOT's list; we assume Class 2).
  4. How UDOT's road-conditions `Restriction` field words an active traction law. It said "none"
     on every road when this was built, so "in effect now" relies on `classifyRoad()` matching
     words like "traction" or "chain". Check during the first storm.
- **"In effect now"** comes from UDOT road conditions (`data/udot/roads.json`), as of the last deploy.

## 3D Live Map (loaded by visitors' browsers, not by collectors)

These are requested straight from each visitor's browser while they use the map. Nothing is
stored or re-hosted by us. Automated tests never call them (`tests/stub-tiles.ts`), except the
one screenshot run.

### CesiumJS
- Apache 2.0. Self-hosted from `site/public/cesium` (copied from the `cesium` npm package at build
  by `scripts/copy-cesium.mjs`), so there's no third-party script CDN.
- Cesium ion is **off** unless `CESIUM_ION_TOKEN` is set at build. With a token, ion World Terrain
  and Google Photorealistic 3D Tiles become available. The token ends up in the page (ion tokens
  are browser tokens by design), so restrict it to the site's domain in the ion dashboard.

### Esri World Imagery (default satellite) + World Boundaries and Places (labels)
- `services.arcgisonline.com`, keyless tile service. Esri requires attribution (shown in the map
  credits and under the map).
- **Checked 2026-12-01 (secondary source, OSM wiki 'Esri'):** free use requires a free ArcGIS developer
  account and *no* revenue from ads or subscriptions. Esri's own item page and E300 terms couldn't be
  read automatically. So the site now switches to USGS imagery and drops the Esri labels whenever
  `PUBLIC_ADS_ENABLED=true` (LiveMap.astro `data-esri`). Earlier note:
- **Open question before ads go on:** Esri's free-use terms for this service are unclear for
  ad-supported sites. A secondary source (OSM wiki, "Esri" page) lists the free-use conditions as:
  a free ArcGIS account, no ad or subscription revenue, and under 1 million tiles/month. Check
  the Terms of Use on the World Imagery item page in ArcGIS Online before `PUBLIC_ADS_ENABLED=true`.
  If it doesn't allow it, switch the default to **USGS imagery** (below, public domain) and drop
  the Esri label layer, or get an ArcGIS plan.

### USGS National Map imagery (optional satellite)
- `basemap.nationalmap.gov/.../USGSImageryOnly`. US government, public domain. CORS allowed.
  Offered in the base map menu as "Satellite (USGS, public domain)".

### OpenStreetMap tiles (streets option)
- `tile.openstreetmap.org`. Data © OpenStreetMap contributors (ODbL), attribution shown.
- OSM's tile usage policy allows light use by sites with attribution and a valid referer, and
  forbids heavy use. Only loaded when a visitor picks "Streets". If traffic grows, move to a
  tile provider (e.g. a paid plan) or self-host.

### Terrain: Mapzen Terrain Tiles on AWS Open Data
- `s3.amazonaws.com/elevation-tiles-prod/terrarium`. Free, keyless, CORS allowed. Sources include
  USGS 3DEP and SRTM; attribution required ("Mapzen Terrain Tiles on AWS"), shown in the credits.
  Decoded in the browser by a small custom terrain provider in `site/src/scripts/live-map.ts`.

### NOAA nowCOAST radar
- `nowcoast.noaa.gov/geoserver/observations/weather_radar/wms`, layer
  `conus_base_reflectivity_mosaic`, time-enabled (about 8 hours of 4-minute scans).
  Public domain (NOAA). CORS allowed.
- **Rate limits:** not published, but its CloudFront firewall returned 403 to our test machine
  for a while after repeated test runs that loaded 12 frames as dozens of tiles each. Fix: the
  map now asks for **one Utah-wide image per frame**, 9 frames (every 15 minutes over 2 hours),
  only while the radar layer is on. That's 9 requests per visitor.

### NOAA Weather Prediction Center winter precipitation
- `mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_prob_winter_precip`. Public domain.
  We show the chance of at least 4 inches of snow for day 1, 2 and 3 (layers 1, 6, 11), one
  Utah-wide image per choice.
- Note: the spec asks for "forecast snowfall shading 24/48/72h". NOAA's public map services don't
  offer gridded snowfall *amounts*; WPC's day 1/2/3 probability is the closest. Exact
  24/48/72-hour amounts are on each pin and in each location's panel (NWS gridpoints).

### NOAA nowCOAST lightning (map layer "Lightning")
- `nowcoast.noaa.gov/geoserver/observations/lightning_detection/wms`, layer
  `ldn_lightning_strike_density` (15-minute steps; we ask for the latest). Public domain (NOAA).
- Same rule as radar: **one Utah + Idaho image**, requested only when a visitor turns the layer on.

### USGS earthquakes (removed)
- Built in step 7, then removed 2026-12-01 at the owner's request (not useful for Utah/Idaho ski
  traffic). Public domain; restore from git history (commit b340f1c) if the site expands to California.

### NIFC WFIGS current fire perimeters (collector: extras.ts -> data/extras/fires.json)
- ArcGIS FeatureServer `WFIGS_Interagency_Perimeters_Current` (NIFC Open Data), one query for the
  Utah + Idaho box, shapes simplified to ~200 m. Every 30 minutes.
- License: the service publishes no license or copyright text (checked 2026-12-01). It is US
  interagency government data; we credit "NIFC WFIGS" and link to nifc.gov. **Owner to confirm**
  on the NIFC Open Data item page before ads go on.
- Includes fires that are 100% contained but still listed as current; the panel shows % contained.

### Wind (no new source)
- The spec lists NOAA GFS for wind. GFS is GRIB2 model data (large binary files) that would need a
  decoder in the collector, so instead the wind layer uses data we already collect:
  **UDOT road weather stations** (measured wind, Utah, hourly; readings older than 3 hours dropped)
  and the **NWS forecast wind for the current hour** at each location (covers Idaho).
  Revisit GFS only if a gridded wind field is wanted later.

### TomTom traffic flow (optional, off until a key is set)
- Raster flow tiles `api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png`, loaded by
  the visitor's browser only while the "Traffic speeds" layer is on. Needs `TOMTOM_API_KEY` as a
  GitHub secret; the build puts it in the page (browser tiles can't hide a key), so **restrict the key
  to goupcanyon.com** in the TomTom developer portal.
- Owner to check before turning on: TomTom's free tier limits (tile requests per day) and their
  attribution and display terms for a public, ad-supported site.

## Avalanche danger (data/extras/avalanche.json, collectors/extras.ts)

- **Feed:** `https://api.avalanche.org/v2/public/products/map-layer`, the public map feed avalanche.org
  builds from the US avalanche centers' forecasts. GeoJSON, about 320 KB for the whole US, one call every
  ~25 minutes. We keep UAC (Utah), SNFAC (Sawtooth), PAC (Payette), IPAC (Idaho Panhandle) and BTAC
  (Bridger-Teton, for Grand Targhee). Per-state URLs (`/map-layer/UT`) return nothing; per-center
  (`/map-layer/UAC`) works.
- **Terms: not published.** Checked 2026-11-30: avalanche.org has no terms-of-use page (404); its
  purpose statement calls the site "a public service to promote avalanche safety and education".
  utahavalanchecenter.org refused automated reads (403), and its JSON forecast URL needs a login (401),
  so we don't use it. Nothing found allows or forbids showing ratings elsewhere.
- **What we show, to stay on the safe side:** only the zone's danger level (1–5, standard North American
  Avalanche Danger Scale), the center's own one-line travel advice word for word, the valid-until time,
  the center's name, and a link to its full forecast. Never the forecast text, problems or photos.
  Expired or missing ratings show as "no current rating", never as Low.
- **Owner to do:** email avalanche.org (or the Utah Avalanche Center) to ask for written OK, especially
  before ads go on. If they say no, drop the job from `collectors/extras.ts` and the card and layer go
  away on the next deploy (they render nothing without data).

## Ski runs and lifts (data/osm/ski.json, collectors/osm-ski.ts)

- **Source:** OpenStreetMap via the public Overpass API (`overpass-api.de`): ways tagged
  `piste:type=downhill` (runs, colored by `piste:difficulty`) and `aerialway=*` lift types, in a
  ~13 x 13 km box around each resort in `data/resorts.json`. **One combined query a week**
  (~40–60 s, ~4 MB), with our User-Agent. Overpass is a free shared server: never query it from tests
  or the browser.
- **License: ODbL.** The map credits "© OpenStreetMap contributors" in the layer row, the map
  credits line and every run/lift panel. Our extract is a derived database, so it stays available
  under the ODbL (it's in this public repo).
- **Accuracy:** volunteer-mapped, can be incomplete or outdated, and says nothing about what's open
  today. Panels say so and send people to the resort's official trail map.
- **Trail maps:** `trailMapUrl` in `data/resorts.json` links to each resort's own trail map page
  (found on their sites 2026-11-30). We never copy or host resort trail map images.

## Ski passes (data/passes.json, hand-edited, build step 8)

- Read by hand from each pass's official site on 2026-11-30: ikonpass.com (shop-passes, ikon-base-pass,
  destinations), mountaincollective.com, indyskipass.com/our-resorts, skiutah.com (Gold, Yeti, Passport),
  visitsaltlake.com (Salt Lake Ski Super Pass guide), plus powdermountain.com and snowbasin.com pass pages.
- Not read: epicpass.com pass pages (sent to a waiting-room queue), so Epic and Epic Local show no day
  counts. Indy's list was only read up to "Mt. Abram", so Indy resorts after M are unknown, not absent.
- Ikon day counts per resort came from a summary of the destinations page, not word-for-word text:
  those entries are `"verified": false` and the site says "check the official site".
- "Power Pass" was asked for but no pass by that name exists on the Utah sites we checked. Owner to say
  what it is.
- Pass links are plain links (no affiliate). Re-check every fall when passes go on sale.

## Planned (not used yet)

| Source | Build step | Notes to check before use |
|---|---|---|
| NOAA nowCOAST (satellite clouds) | later | Same one-image approach as radar. |

## Skipped

None yet.
