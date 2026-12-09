# Target World

Target World is a self-hosted build of [World Monitor](https://github.com/koala73/worldmonitor), taken from v2.11.11 (commit `cdc033d`) and modified from 2026-12-09 on. It is an independent fork. World Monitor's authors do not run, endorse or support it.

The code is licensed AGPL-3.0-only, the same as upstream ([LICENSE](LICENSE)). The footer of every page links to this repository, which is the source of the running site. If you change the code and put it on the web, keep that link pointing at your changed source (`SOURCE_URL` in [src/config/brand.ts](src/config/brand.ts)).

## What this fork changes

- **The plan is fixed when the image is built.** `VITE_SELFHOST_PLAN` names a plan of [convex/config/productCatalog.ts](convex/config/productCatalog.ts) and every visitor is served with that plan's features. The default is `pro_business_annual`. An empty value builds the stock free tier.
- **The API serves the dashboard as the instance operator.** With a plan set, the container generates an operator key at start and the sidecar adds it to dashboard requests, so the routes upstream reserves for paid plans answer.
- **Optional sign-in.** Set `SITE_PASSWORD` and every page asks for a user name and that password before it loads. Without it the site is open to anyone who has the address.
- **One container.** `docker build .` produces an image with the dashboard, the API, Redis, the relay and the data seeders together, for hosts that run one container per site.
- **Its own name.** The site calls itself Target World and says it is based on World Monitor, as upstream's [trademark policy](TRADEMARK.md) asks of forks. Change `SITE_NAME` in [src/config/brand.ts](src/config/brand.ts) to rename it.
- **No sales pages.** `/pro` redirects to the dashboard. Nothing can be bought from this instance.
- **No contact with the hosted site.** Loading the dashboard makes a visitor's browser contact no `worldmonitor.app` host: the image is built without the Umami tracker, serves its own copy of the country boundary overrides, and its pages drop the preconnects, the canonical address and the structured data that belong to the hosted site ([shared/selfhost-page.ts](shared/selfhost-page.ts)). The basemap and the panels a visitor opens still load from their own providers, as [SELF_HOSTING.md](SELF_HOSTING.md#privacy-switches) lists.

## Run it

```bash
docker build -t target-world .
```

```bash
docker run -p 8080:8080 -e SITE_PASSWORD='choose-a-password' target-world
```

Open `http://localhost:8080`. The map and panels fill in over the first half hour as the seeders finish their first pass.

Each push to `main` also publishes the built image, so a host can run it without building:

```bash
docker run -p 8080:8080 -e SITE_PASSWORD='choose-a-password' ghcr.io/azjester/target-world:latest
```

If the pull asks you to sign in, the package is still private: set its visibility to public under the repository's Packages on GitHub.

The compose install from [SELF_HOSTING.md](SELF_HOSTING.md) also works and gets the same plan. Build it locally, because the image name in `docker-compose.yml` is upstream's published image, which has no plan set:

```bash
docker compose up -d --build
```

## Put it on the web

Any host that builds a Dockerfile from a GitHub repository and runs one container will do. It needs these settings:

| Setting | Value |
|---|---|
| Port | `8080` |
| Health check path | `/api/sidecar-health` |
| Memory | 2 GB or more |
| Disk (optional) | mount at `/data` to keep seeded data across restarts |

## Settings

Set these as environment variables on the host. All are optional.

| Variable | What it does |
|---|---|
| `SITE_PASSWORD` | Turns on the sign-in. Sign-in also decides who is served as the operator: without the password a caller only gets the public API. |
| `SITE_USER` | User name for the sign-in. Default `admin`. |
| `LLM_API_URL`, `LLM_API_KEY`, `LLM_MODEL` | An OpenAI-compatible endpoint for the AI features (analyst chat, briefs, summaries). Set all three. `OPENROUTER_API_KEY` is the alternative. |
| Data provider keys | Many feeds need a key from their provider (`FINNHUB_API_KEY`, `NASA_FIRMS_API_KEY`, `ACLED_ACCESS_TOKEN` and others). [SELF_HOSTING.md](SELF_HOSTING.md) lists them, with which are free. Panels whose feed has no key stay empty. |
| `SEED_INTERVAL_SECONDS` | Pause between seeder passes. Default `1800`. `0` runs one pass. |
| `SEED_TIMEOUT` | Longest one seeder may run, in seconds. Default `300`. |
| `REDIS_MAXMEMORY` | Memory cap of the built-in Redis. Default `256mb`. |

`VITE_SELFHOST_PLAN` is a build argument, not a runtime setting: `docker build --build-arg VITE_SELFHOST_PLAN= .` builds the free tier.

## What the Pro Business plan means here

The build unlocks what the dashboard itself gates by plan: the Pro panels, 25 dashboards, export to CSV, JSON and PDF, tab focus, travel risk assessment, playback and the plan-gated API routes.

It does not include what upstream provides as a hosted service:

- **Accounts.** There is no sign-up or login per person. API keys, embed keys, MCP client registration, alert rules and notifications, dashboards synced between devices, team dashboards and billing are tied to an upstream account and are hidden or unavailable.
- **Upstream's data and AI.** This instance collects its own data with its own provider keys and calls the LLM you configure. Feeds without a key and AI features without an LLM stay empty.
- **Support, history depth and a commercial license.** Those come with a paid upstream plan, not with this code.

The server treats signed-in dashboard traffic as the operator of the instance, which is broader than one Pro Business seat. Use `SITE_PASSWORD` on any address other people can reach.
