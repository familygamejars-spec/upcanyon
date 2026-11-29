# Data sources

Every source UpCanyon uses, its terms, its rate limit, and how we credit it.
Add a row before adding a collector. If a source's robots.txt or terms forbid
our use, list it under "Skipped" with the reason and don't use it.

## In use

### National Weather Service API (api.weather.gov)
- **Used for:** 7-day forecast, hourly forecast, nearest station observation, active alerts.
- **Collector:** `collectors/nws-weather.ts`, every 30 minutes (GitHub Actions `collect.yml`).
- **Key:** none. NWS requires an identifying `User-Agent` with contact info. We send
  `UpCanyon/0.1 (+https://upcanyon.com; $CONTACT_EMAIL)`.
- **Terms:** NWS data is a US government work and in the public domain. NWS asks for
  attribution and says not to imply endorsement. Docs: https://www.weather.gov/documentation/services-web-api
- **Rate limit:** not published; NWS says "reasonable" use and may return 429 for abuse.
  We make 1 call per second at most (`collectors/lib/http.ts`), back off on 429/5xx, and
  cache `/points` lookups in `data/nws/points.json`. About 30 calls per run.
- **Credit:** "Source: National Weather Service" with a link to that spot's NWS forecast, on every page.
- **Caveat:** NWS has no observation stations inside most canyons. A station only counts as
  "conditions here" if it's within 10 km and 400 m of elevation of the location. Otherwise the
  page shows the NWS hourly forecast for that exact point, labelled "Estimated".

## Planned (not used yet)

| Source | Build step | Notes to check before use |
|---|---|---|
| UDOT Traffic API (udottraffic.utah.gov/developers/doc) | 3 | Free key (`UDOT_API_KEY`). Limit 10 calls / 60 s; we will use ≤ 1 call / 7 s. Camera image terms to be recorded here. |
| NOAA nowCOAST (radar, satellite, lightning) | 4, 7 | Public domain; check service usage notes. |
| NOAA GFS (wind) | 7 | Public domain. |
| WFIGS / NIFC (fire perimeters) | 7 | Check terms. |
| USGS earthquakes | 7 | Public domain. |
| TomTom traffic flow | 7 | Optional `TOMTOM_API_KEY`; check terms for display and attribution. |
| Utah Avalanche Center | later | Check terms first; always link back. |
| Resort/trail webcams | 6 | Only with owner permission (`data/webcams.json`). |

## Skipped

None yet.
