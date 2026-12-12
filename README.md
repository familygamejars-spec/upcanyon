# UpCanyon

Live Utah canyon, ski and freeway conditions. A static site with no server: GitHub
Actions runs the data collectors on a schedule, commits the JSON to `/data`, builds the
site and uploads it to Cloudflare Pages.

The full spec is in [CLAUDE.md](CLAUDE.md). Data sources and their terms are in [SOURCES.md](SOURCES.md).

## What's in the repo

| Path | What |
|---|---|
| `site/` | Astro (static) + TypeScript + Tailwind. One page per location from `data/locations.json`. |
| `collectors/` | Node + TypeScript scripts that fetch data. Node 24+ runs the `.ts` files directly, so there's no build step. |
| `collectors/lib/http.ts` | Polite fetch: per-host rate limit, retries with backoff, User-Agent with contact email. |
| `collectors/lib/store.ts` | Writes `/data` atomically and keeps the last good copy if a run fails. |
| `collectors/nws-weather.ts` | NWS forecasts, observations, alerts and snow totals → `data/weather/<slug>.json`; statewide alerts with outlines → `data/nws/alerts-ut.json`. Every 30 min. |
| `collectors/udot.ts` | UDOT roads, passes, events, alerts, plows (+ 60-min history), signs every 10 min; cameras and weather stations hourly → `data/udot/`. |
| `site/src/scripts/live-map.ts` | The 3D Live Map on the home page (CesiumJS): presets, layers, side panel, storm mode. |
| `site/src/pages/map-data.json.ts` | Builds `/map-data.json`, the small file the map loads (pins, roads, cams, plows, incidents, signs, alerts). |
| `scripts/copy-cesium.mjs` | Copies CesiumJS into `site/public/cesium` before every build (gitignored). |
| `data/traction-rules.json` | Hand-edited traction law rules and routes for the chain checker. |
| `collectors/run-all.ts` | Runs whichever collectors are due; fails only if all of them fail. `--force` runs everything. |
| `data/meta.json` | When each data file was last fetched / last changed, and any error. The only file that changes every run. |
| `data/locations.json` | Hand-edited list of locations (canyons, ski areas, freeway segments). Add an entry to get a new page. |
| `data/resorts.json` | Hand-edited ski resorts shown on the map (name, base-area lat/lon, website, lift hours when verified). |
| `scripts/add-webcam.ts` | Adds a cam to `data/webcams.json` after checking it. |
| `site/src/pages/incidents.astro`, `cams.astro` | Statewide incidents page and all-cams page (`/cams.json` holds the full camera list). |
| `tests/` | Playwright tests. Screenshots are saved to `tests/screenshots/` (not committed). |
| `.github/workflows/collect.yml` | Runs every 10 minutes: collects what's due, commits `/data` if it changed, and deploys. |
| `.github/workflows/deploy.yml` | Builds and uploads the site to Cloudflare Pages on every push to `main`. |
| `.github/workflows/test.yml` | On every push, builds the site and runs the tests; opens an issue if they fail. |

## Run it on your computer

You need Node 24 or newer (`.nvmrc` says 26).

```sh
npm install
cp .env.example .env          # then set CONTACT_EMAIL and UDOT_API_KEY
npm run collect               # fetch whatever is due into /data
npm run collect -- --force    # fetch everything now
npm run dev                   # http://localhost:4321, live reload
```

Other commands:

```sh
npm run build                 # static site → site/dist
npm run preview               # serve site/dist on http://localhost:4321
npx playwright install chromium   # once
npm test                      # build, serve and run all Playwright tests
npm run deploy                # upload site/dist to Cloudflare (needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID)
```

## The 3D Live Map

**Moving around (works like Google Maps):** drag to move; scroll, trackpad-pinch or double-click to zoom
at the cursor; Shift+drag, Ctrl+drag or right-drag to rotate and tilt; arrow keys pan and Shift+arrows
rotate/tilt. On phones: one finger moves, two fingers pinch, twist and tilt. Buttons on the right do the
same (compass = face north, 2D/3D = straight down or tilted), plus **Go to…** and **full screen**.

**Adding a ski resort:** add an entry to `data/resorts.json` (name, lat/lon of the base area, website,
and the `location` slug whose road status applies). It shows up on the map and in Go to… on the next
deploy. Lift hours: fill `hours`, `hoursSource` and `hoursVerified` from the resort's own site; until
then the map links to the resort's website instead of guessing.

The home page map runs entirely in the visitor's browser (CesiumJS, served from this site). It
loads `/map-data.json`, which is rebuilt from `/data` on every deploy, so it's as fresh as the
last collector run. Radar and snowfall shading load live from NOAA only while those layers are on.

- **Presets:** *Ski & Snow* (pins, radar, snowfall, alerts) and *Roads & Traffic* (pins, road
  conditions, cams, plows, incidents, signs, alerts). Any layer can be toggled in **Layers**; each
  layer shows its source and when it was last updated.
- **Storm mode** turns on automatically when any location has an NWS *Winter Storm Warning*: the
  map opens closer on the canyons with radar and plows on, and a red banner says why.
- **Base map:** Esri satellite by default; USGS satellite (public domain) and OpenStreetMap are in
  the Layers menu. See SOURCES.md before turning on ads.
- **Extra layers (off until turned on in Layers):** *Wind* (arrows from UDOT weather stations,
  solid = measured, hollow = NWS forecast; shown when zoomed in), *Lightning* (NOAA, latest 15 min),
  *Wildfire perimeters* (NIFC) and *Avalanche danger* (zones colored by today's rating from the
  avalanche centers via avalanche.org). Fires and avalanche zones come from `collectors/extras.ts`
  every 30 minutes into `data/extras/`. Mountain location pages also get a "Backcountry avalanche
  danger" card linking to the center's full forecast.
- **Ski runs and lifts (on in Ski & Snow):** OpenStreetMap runs colored by difficulty and lifts in red,
  drawn when zoomed in to a resort. `collectors/osm-ski.ts` refreshes `data/osm/ski.json` weekly; the
  map fetches `/ski-runs.json` only when the layer is on. Resort cards link to each resort's own
  trail map (`trailMapUrl` in `data/resorts.json`).
- **Traffic speeds (optional, TomTom):** create a free key at developer.tomtom.com, restrict it to
  `goupcanyon.com`, and add it as the GitHub secret `TOMTOM_API_KEY`. The next deploy adds a
  *Traffic speeds* layer and includes it in the *Roads & Traffic* preset. Without the secret the
  layer simply doesn't appear. The key is visible in the page (browser map tiles need it), which is
  why the domain restriction matters.
- **Optional:** set `CESIUM_ION_TOKEN` (GitHub secret + pass it to the build) to add ion terrain
  and Google Photorealistic 3D Tiles. Off by default; the free keyless terrain works without it.
- **Camera views** (where the map opens on desktop and phone) are `VIEWS` at the top of
  `site/src/scripts/live-map.ts`.

## Traction law checker

`/traction-checker` and a widget on each canyon page. It runs entirely in the visitor's browser:
nothing they pick is sent anywhere. The rules live in `data/traction-rules.json` (one entry per
class, one per route, with UDOT's exact wording and a source link). To add a route, add an entry
to `routes` with its class and the exact UDOT road segment names (same names as in
`locations.json`). The tests check every combination of answers on every route.

## Edit the locations

Open `data/locations.json` and change the `intro` text, or add a location with a new
`slug`. The `lat`/`lon` is the spot the forecast is for, so put it where people actually
go (near the resorts, or the summit for a pass). Run `npm run collect` and the new page appears.

Each location also has a `udot` block:
- `roads`: UDOT road-condition segment names, exactly as UDOT spells them
  (e.g. `"SR-210 Upper Little Cottonwood Canyon"`).
- `passes`: UDOT mountain pass names, for the road weather station readings.
- `eventRadiusKm`: how far from `lat`/`lon` to list UDOT incidents, roadwork and cams.
- `corridorKm` (freeways and canyons): instead of a circle, list incidents and cams within this many
  km of the UDOT road lines named in `roads`. UDOT's own roadway names are too inconsistent to match
  by name (I-80 shows up as "Dwight D. Eisenhower Highway", hundreds of cams say "Unknown").
- `clip` (optional): `{ "south", "north", "west", "east" }` box. Only incidents and cams inside it
  count. Used where one long UDOT segment is shared by two pages (e.g. I-15 Salt Lake / Davis County).

Freeway segments are locations with `"type": "freeway"`. They get a page, a status card and a spot
in the incidents and cams filters, but no map pin (the map already colors the road itself).

If UDOT renames a segment, the collector prints a `WARN` line naming the location, and the page
shows "No report" for that road until you fix the name.

## Add your own videos (GoPro runs)

1. Upload the video to YouTube (public or unlisted both work). Turn on **Allow embedding** in the
   video's settings (it's on by default).
2. Open `data/locations.json`, find the place, and add it to its `videos` list:
   ```json
   "videos": [
     {
       "title": "Snowbird: Chip's Run, top to bottom",
       "youtube": "https://youtu.be/XXXXXXXXXXX",
       "description": "Groomed blue from the top of the tram, about 3 miles.",
       "recordedOn": "2027-01-15"
     }
   ]
   ```
3. Commit and push. The video shows on that page under "See it before you go". It only loads from
   YouTube when a visitor presses play, so the page stays fast and nobody is tracked until then.

## Add a cam (resort, trailhead or your own)

The easy way is the script, which checks everything before it saves:

```sh
node scripts/add-webcam.ts --location little-cottonwood-canyon --name "Alta Collins base" \
  --shows "base area, lift line" --kind page --url https://www.alta.com/weather \
  --source-name "Alta Ski Area" --source-url https://www.alta.com/ \
  --permission pending --note "Asked marketing on 2026-11-30"
```

Add `--dry-run` to see the entry without saving it. Or edit `data/webcams.json` by hand (copy an
entry that's there). The important fields:
- `location`: the slug of the page it belongs on.
- `kind`: `page` (a link to a page of cams), `image` (a still image URL) or `youtube` (a YouTube live
  stream or video).
- `permission`: `link-only` (shows a card linking to the owner's site), `pending` (asked, waiting) or
  `allowed` (we may show the image/stream on our page). Only set `allowed` when the owner said yes, and
  write who said yes and when in `permissionNote`. For your own cams that's you.

UDOT road cams need no setup: each page shows the 6 nearest working UDOT cameras automatically, and
`/cams/` lists every UDOT camera in Utah (filter by place, search by road) plus every webcams.json cam.

## Idaho

Idaho ski areas are locations with `"state": "ID"` in `data/locations.json` (resorts in
`data/resorts.json`, including Grand Targhee, WY, reached from Driggs). They get pages, status cards
and map pins with NWS forecasts, snow totals and alerts, plus Idaho 511 road conditions, incidents and
camera links from `collectors/idaho.ts` (needs `IDAHO_511_API_KEY`).

Each Idaho location has an `idaho` block:
- `routes`: Idaho 511 route names (`"SH-75"`, `"US-95"`, `"I-90"`). Road segments on those routes that
  come within `radiusKm` of the location count toward its status.
- `radiusKm`: also how far away incidents and cameras are listed.

Idaho cameras are link cards to Idaho 511 (no image terms published; see SOURCES.md). UDOT data
never shows on an Idaho page and vice versa. Storm mode only reacts to Utah warnings.

## Mountain TV (`/live/`)

Every resort with YouTube live cams gets a wall at `/live/<resort-id>/`: all its cams on one screen
for a spare monitor, TV or phone. Views: **Wall** (every cam at once, sized to fit the screen),
**Spotlight** (one big, rotating) and **One at a time** (one player, lightest on data; the phone default).
Keys: arrows switch, Space pauses, F full screen, 1/2/3 views. Controls fade after 4 s without the mouse.
YouTube loads only after **Start**; for a kiosk or TV bookmark `/live/<resort-id>/?autostart=1`.

A cam joins a wall when its `data/webcams.json` entry is `kind: "youtube"`, `permission: "allowed"`
and has `resort` set to an id from `data/resorts.json`.

Clicking any camera on the site (resort live cams, UDOT and Idaho 511 road cams) opens it in a large
window with zoom (scroll, pinch, double-click, + / −) and a small link to the source
(`site/src/scripts/cam-lightbox.ts`).

## Traffic page (`/incidents/`)

`/incidents/` lists every crash, closure and construction zone UDOT is reporting, newest first, with
UDOT's statewide alerts on top. Filter by freeway/canyon and by type; location pages link to it with
`?where=<slug>` when they have more than 6. Official UDOT data only: no user reports.

## Google: Search Console and ads

Everything is built and switched off. To turn it on:

**Search Console (free, do this first).** search.google.com/search-console → Add property →
*Domain* → `goupcanyon.com`. Google shows a TXT record; add it in Cloudflare → goupcanyon.com →
DNS → Add record (Type TXT, Name `@`). Click Verify, then Sitemaps → submit `sitemap.xml`.
(Or use the *URL prefix* + *HTML tag* method: paste only the `content="..."` value into
`searchConsoleVerification` in `data/google.json` and push.)

**AdSense.** adsense.google.com → sign up with the site `goupcanyon.com`. Then:
1. Put the publisher ID (`ca-pub-…`) in `data/google.json` → `adsenseClient`. That also fills
   `/ads.txt`, which AdSense checks.
2. In AdSense create one *Display ad* unit per space and paste each numeric ID into `adSlots`:
   `home-after-list`, `location-after-roads`, `location-bottom`, `passes-middle`, `traffic-bottom`.
3. GitHub → Settings → Secrets and variables → Actions → *Variables* → `PUBLIC_ADS_ENABLED` = `true`.

With ads on: ads are **non-personalized** by default (`nonPersonalizedOnly`), `/privacy` and
`/disclosure` switch to the ads wording automatically, and the map's satellite layer switches from
Esri to public-domain USGS imagery (Esri's free terms exclude ad-supported sites; see SOURCES.md).
Before step 3 you can preview where ads go: set the variable with no `adsenseClient` and dashed
"Advertisement" boxes show instead.

## Set up Cloudflare Pages (one time, about 5 minutes)

The site is deployed from GitHub Actions with Cloudflare's `wrangler` tool (a "direct
upload"), not by connecting the repo in Cloudflare. That's because the free Pages plan allows
500 Git builds a month, and refreshing data every 30 minutes would need about 1,440.
Direct uploads don't count toward that limit.

- `deploy.yml` deploys on every push to `main`.
- `collect.yml` deploys after each data refresh that changed something.
- The first deploy creates the Pages project `upcanyon` → https://upcanyon.pages.dev

Don't also connect the repo under "Connect to Git" in Cloudflare, or you'll use up the build quota.

### 1. Make a Cloudflare API token

1. Sign in at https://dash.cloudflare.com (familygamejars@gmail.com).
2. Top right: profile icon → **My Profile** → **API Tokens** → **Create Token**.
3. Next to **Create Custom Token**, click **Get started**.
4. Name it `upcanyon-deploy`. Under **Permissions**, choose **Account** → **Cloudflare Pages** → **Edit**.
5. **Continue to summary** → **Create Token**, then copy the token. Cloudflare shows it only once.

### 2. Find your account ID

On the Cloudflare dashboard home, click your account. The long string of letters and numbers in the
browser address bar (`dash.cloudflare.com/<this part>/...`) is the account ID. It's also on
**Workers & Pages** in the right-hand column, labelled **Account ID**.

### 3. Add the secrets in GitHub

Go to https://github.com/familygamejars-spec/upcanyon/settings/secrets/actions and click
**New repository secret** three times:

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | the token from step 1 |
| `CLOUDFLARE_ACCOUNT_ID` | the ID from step 2 |
| `CONTACT_EMAIL` | an email NWS and UDOT can contact you on about the collector. It goes only in the request header to those APIs, never on the site. |

### 4. Run it once

At https://github.com/familygamejars-spec/upcanyon/actions click **Deploy** → **Run workflow**.
After about a minute the site is live at https://upcanyon.pages.dev. **Collect data** then runs by
itself every 30 minutes (GitHub sometimes starts scheduled runs a few minutes late, which is normal).

### Domain

The site lives at **https://goupcanyon.com** (registered on Cloudflare, same account).

- Pages project `upcanyon` → **Custom domains**: `goupcanyon.com` and `www.goupcanyon.com`.
- Zone Redirect Rule: `www` → root (301, keeps path and query).
- Account Bulk Redirect: `upcanyon.pages.dev` → `https://goupcanyon.com` (301, keeps path and query).
  Preview URLs (`<hash>.upcanyon.pages.dev`) are not redirected.
- GitHub Actions variable `SITE_URL` = `https://goupcanyon.com` (canonical links, sitemap, robots).
- Email Routing: `contact@goupcanyon.com` → the owner's inbox. `CONTACT_EMAIL` secret uses it.

### Limits

- GitHub Actions minutes are unlimited because the repo is public. A private repo would get
  only 2,000 minutes a month, which the 10-minute schedule (about 4,300 runs a month) would use up.
- Cloudflare Pages direct uploads: no monthly build cap on the free plan, and up to 20,000 files per deploy.

## Move to a new server

The collectors need only Node and the variables in `.env`, and write to `/data` (override with
`DATA_DIR`), so they run the same from GitHub Actions, a laptop or a container. The site stays on
Cloudflare Pages either way.

To run the collectors on your own machine (any x86_64 or arm64 box with Docker, e.g. a Raspberry Pi):

1. `git clone` the repo and `cd` into it.
2. `cp .env.example .env` and fill in `CONTACT_EMAIL`, `UDOT_API_KEY`, `IDAHO_511_API_KEY`.
3. `docker compose up -d`. Collectors run every 10 minutes and write into `./data`.
4. `docker compose logs -f` to watch a run.
5. Turn off the schedule in `.github/workflows/collect.yml` so the two don't both call UDOT
   (their rate limit is shared per key).
6. To publish, either commit and push `data/` from that machine (the deploy workflow rebuilds the
   site), or add `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` to `.env` and run `npm ci && npm run build && npm run deploy` on a timer.

The `docker` workflow builds the image for both CPU types on every collector change, so this keeps working.

## Collect timing (Cloudflare cron trigger)

GitHub's own cron for `collect.yml` fires only about hourly on this repo, so a tiny Cloudflare Worker
(`workers/collect-trigger/`) starts the workflow every 10 minutes through `workflow_dispatch`, skipping
when a run is already queued or running. It uses one secret, `GH_TOKEN`: a fine-grained GitHub token
for this repo only with **Actions: read and write** (named `upcanyon-collect-trigger`, expires
2027-05-15; make a new one before then).

```sh
npx wrangler deploy --config workers/collect-trigger/wrangler.toml
npx wrangler secret put GH_TOKEN --config workers/collect-trigger/wrangler.toml
```
