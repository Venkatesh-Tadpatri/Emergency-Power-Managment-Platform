# Dual-mode setup: local dev + Cloudflare customer/UAT testing

Runs a **second** frontend (port 5174) alongside your normal local dev frontend
(port 5173), so a customer can hit a public Cloudflare Quick Tunnel URL for UAT
while you keep developing against `localhost` — without touching the backend
or either database. Sign-in is CPC's own email + password (with emailed codes),
served by the backend, so no separate identity service needs a tunnel.

## What's shared vs. separate

| Service | Local dev | Customer testing |
| --- | --- | --- |
| Frontend | `localhost:5173` (existing `docker-compose.yml`, untouched) | `localhost:5174` (new `docker-compose.cloudflare.yml`) → tunneled publicly |
| Backend | `localhost:8000` — **same one container**, used by both | tunneled publicly, same container |
| MySQL / InfluxDB | unchanged, never exposed publicly | unchanged |

Only the frontend is duplicated. The backend is the same process serving both
audiences at once — there's no second backend to keep in sync.

## Files involved

| File | Purpose |
| --- | --- |
| `.env` (root) | Unchanged for `VITE_*` (still `localhost`). `CORS_ORIGINS` now also lists the current customer-frontend tunnel origin — see [Backend CORS](#backend-cors) below. |
| `docker-compose.yml` | Unchanged. Still the source of truth for `localhost:5173`. |
| `docker-compose.cloudflare.yml` | **New.** Standalone compose project (`cpc-customer-testing`) defining one service, `frontend-cloudflare`, on port 5174. Run it with its own `-f` flag — it is never merged with the main compose file. |
| `.env.cloudflare` | **New, gitignored** (matches the `.env.*` pattern already in `.gitignore`). Holds the customer frontend's `VITE_*` values, pointed at the backend Cloudflare tunnel. |
| `.env.cloudflare.example` | **New, committed.** Template for the file above. |
| `frontend-release/` | **New, gitignored.** A separate copy of `frontend/`, with its own `node_modules` installed. `docker-compose.cloudflare.yml`'s `frontend-cloudflare` service serves from this folder, not `frontend/` — see "Releasing to the customer frontend" below. |

## Releasing to the customer frontend

**As of 2026-09-18, `frontend-cloudflare` no longer reads from `frontend/` directly.**
Originally both the 5173 (local dev) and 5174 (customer) frontends bind-mounted the same
`frontend/` folder, so every local edit — even unsaved work-in-progress — appeared on the
public customer URL instantly. That's rarely what you want during a live customer
test, so `frontend-cloudflare` now serves from a separate `frontend-release/` folder
instead. Editing `frontend/` only ever affects `localhost:5173`.

To push your current local changes out to the customer:

```powershell
cd "C:\Users\Venkatesh\Desktop\Emergency Power Management Platform"
robocopy frontend frontend-release /MIR /XD node_modules dist /XF tsconfig.tsbuildinfo "vite.config.ts.timestamp-*" /NFL /NDL /NJH /NJS
docker compose -f docker-compose.cloudflare.yml up -d --build --force-recreate frontend-cloudflare
```

`/MIR` (not `/E`) also deletes files that were removed from `frontend/`, so the release copy
never keeps stale modules. Robocopy exit codes `0`–`7` all mean success.

The customer service is a **production build** (`frontend-release/Dockerfile.customer`: Vite
build served by nginx on 5174), not a dev server — so `--build` is required; recreating the
container without it keeps serving the previous bundle. The build reads
`VITE_API_BASE` from the compose build arg (`https://api-test.mepstrait.in`).

Then confirm it actually deployed before telling the customer:

```powershell
curl https://empm-test.mepstrait.in/ | Select-String "<title>"
```

**Gotcha (hit and fixed on the first release under this setup):** don't run `npm install`
for `frontend-release/` on the Windows host and bind-mount the whole folder including
`node_modules` — native deps like Rollup's platform-specific binary
(`@rollup/rollup-linux-x64-gnu`) are built per-OS, so a Windows-installed `node_modules`
crashes Vite inside the Linux container (`Cannot find module '@rollup/rollup-linux-x64-gnu'`).
`docker-compose.cloudflare.yml` avoids this by mounting `node_modules` from a separate
named Docker volume (`frontend_release_node_modules`), seeded from the image's own
Linux-built `node_modules` (the Dockerfile's `RUN npm install`) rather than the host's copy
— `robocopy`'s `/XD node_modules` above keeps the host copy out of the sync entirely, so
this shouldn't come up again as long as that exclusion stays in the command.

Neither `vite.config.ts` nor the backend's
CORS *code* needed changes — they were already environment/origin-driven:

- `vite.config.ts` already has `host: true` and `allowedHosts: true`, and its
  `server.port: 5173` is only a default — the cloudflare compose file passes
  `--port 5174` on the CLI, which overrides it. Nothing to change here.

## Start local development (unchanged)

```powershell
cd "C:\Users\Venkatesh\Desktop\Emergency Power Management Platform"
docker compose up -d
```

→ `http://localhost:5173`. Exactly as before.

## Start customer testing

```powershell
cd "C:\Users\Venkatesh\Desktop\Emergency Power Management Platform"
docker compose -f docker-compose.cloudflare.yml up -d --build
docker compose -f docker-compose.cloudflare.yml ps
```

→ `http://localhost:5174` locally. This does **not** stop or restart anything
from the main `docker compose` project — both frontends run at once.

Verify it picked up the Cloudflare env values (don't assume — check):

```powershell
docker exec cpc-customer-testing-frontend-cloudflare-1 sh -c "echo $env:VITE_API_BASE"
```

(In bash: `docker exec cpc-customer-testing-frontend-cloudflare-1 sh -c 'echo $VITE_API_BASE'`.)

## Cloudflared tunnels

Two separate PowerShell windows, both left running for the duration of the
customer session:

```powershell
# Customer frontend — points at 5174, NOT 5173
& "C:\Users\Venkatesh\Cloudflared\cloudflared-windows-amd64.exe" tunnel --url http://localhost:5174

# Backend (same container local dev already uses)
& "C:\Users\Venkatesh\Cloudflared\cloudflared-windows-amd64.exe" tunnel --url http://localhost:8000
```

Each prints a random `https://<random-words>.trycloudflare.com` URL. Copy the
two URLs into the places listed in [Updating the URLs](#updating-the-urls-when-a-quick-tunnel-restarts).

## Backend CORS

The backend is one shared FastAPI process serving both frontends, so its
CORS allow-list (`CORS_ORIGINS` in root `.env`) has to include **every**
origin that talks to it at once. That means the customer frontend's tunnel
origin does have to go into root `.env` — there's no way around this without
running a second backend (which was explicitly out of scope), since CORS is
a property of the one shared process, not of either frontend individually.

This is additive only — the existing `http://localhost:5173` and
`http://192.168.1.27:5173` origins are untouched, so local login/API calls
are unaffected:

```
CORS_ORIGINS=http://localhost:5173,http://192.168.1.27:5173,https://<current-customer-frontend-tunnel>.trycloudflare.com
```

Verified live in this session:

```
$ curl -X OPTIONS http://localhost:8000/api/companies -H "Origin: https://discovery-knows-gravity-cost.trycloudflare.com" ...
access-control-allow-origin: https://discovery-knows-gravity-cost.trycloudflare.com
$ curl -X OPTIONS http://localhost:8000/api/companies -H "Origin: http://localhost:5173" ...
access-control-allow-origin: http://localhost:5173
```

CORS_ORIGINS is read once at process start, so after editing it:

```powershell
docker compose up -d --force-recreate backend
```

## Updating the URLs when a Quick Tunnel restarts

Quick Tunnel hostnames are random and change every time `cloudflared`
restarts. Whenever that happens:

1. **Frontend tunnel (→ 5174) changed** — nothing to update in config; the
   frontend itself doesn't need to know its own public URL.
2. **Backend tunnel (→ 8000) changed** — edit `VITE_API_BASE` in
   `.env.cloudflare` to the new URL, then:
   ```powershell
   docker compose -f docker-compose.cloudflare.yml up -d --force-recreate frontend-cloudflare
   ```
3. **Customer frontend's own public origin changed** (new frontend tunnel
   hostname) — update `CORS_ORIGINS` in root `.env` to the new origin (see
   [Backend CORS](#backend-cors)), then
   `docker compose up -d --force-recreate backend`.

## Stopping customer testing

```powershell
docker compose -f docker-compose.cloudflare.yml down
```

Leaves the main `docker compose` project (backend/mysql/influxdb/the
5173 frontend) running untouched. Then Ctrl+C the two `cloudflared`
windows.

## Verifying localhost still works

```powershell
curl http://localhost:5173
curl http://localhost:8000/health
```

The last one should report the API as healthy. Then log in
at `http://localhost:5173` as you normally would — this was re-verified
working in this session after all of the above changes.

## Current values (as of this setup)

As of 2026-09-18, the frontend is served through a **named** (stable)
Cloudflare Tunnel — these hostnames do not change on restart, unlike the Quick Tunnel
URLs this section used to list:

- Customer frontend: `https://empm-test.mepstrait.in`
- Backend: still the old Quick Tunnel URL below — no stable public backend route was set
  up as part of the named-tunnel migration. Update `VITE_API_BASE` in `.env.cloudflare`
  once one exists, then `docker compose -f docker-compose.cloudflare.yml up -d --force-recreate frontend-cloudflare`.
  `https://warranty-issues-solved-perform.trycloudflare.com` (likely stale/dead)
