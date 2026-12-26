# Dashboard

> React frontend for real-time RootLens monitoring and RCA visualization.

## Quick Start

```bash
cd dashboard
npm install
cp .env.example .env.local  
npm start
# → http://localhost:3000
```

## Configuration

| Variable | Description |
|----------|-------------|
| `REACT_APP_API_URL` | RootLens API base URL without `/api` (e.g. `http://localhost:8080`) |

Create React App inlines this at build time. Set it in `.env.local` for development, as a Docker build argument, or in the Vercel project's environment variables. In a production build without it, the dashboard runs the browser demo (see below).

## Pages

| Page | Route | Description |
|------|-------|-------------|
| Landing | `/` | What RootLens does, how it works, measured explainer accuracy |
| Research | `/research` | Method, results and limitations |
| Docs | `/docs` | Running, configuring and reading a diagnosis |
| Overview | `/dashboard` | Component health (API, Kubernetes, RabbitMQ, ML) and the latest diagnosis |
| Workloads | `/workload` | Publish a message spike to trigger KEDA scaling |
| Live Metrics | `/metrics` | Queue depth, ready vs desired replicas, message rate; chart or table view, CSV export |
| Root Cause | `/analysis` | Run analysis: measured delays against thresholds, confidence breakdown, sub-cause |

`/about`, `/features`, `/pricing` and `/contact` redirect to current pages.

A research-prototype notice appears when the site is opened (once per browser session) and can be reopened from the **Research prototype** chip. Results computed without a connected cluster are labelled **Simulated data** (`data_source: "simulated"` in the API response), and the top bar shows **Demo mode**.

## Design

Datadog-style workspace (navy navigation, light data canvas) with iOS-style details: system font, sheet dialogs, segmented controls, a bottom tab bar on phones, and motion that respects `prefers-reduced-motion`.

- `src/styles/tokens.css`: colours, type, radii, shadows, motion
- `src/styles/base.css`: buttons, cards, badges, forms, tables, sheets
- `src/styles/shell.css`, `pages.css`, `site.css`: app shell, app pages, public site

Charts use one brand-blue series; targets and thresholds are dashed grey reference lines. Status colours always come with an icon or label.

## Deploying to Vercel

Import the repository. Either setting works:

- **Root Directory = `dashboard`** (recommended): uses `dashboard/vercel.json`.
- **Root Directory = repository root**: the root `vercel.json` builds `dashboard/` and serves `dashboard/build`.

Both configure the Create React App build, the SPA rewrite (deep links such as `/analysis` work), long-lived caching for hashed assets, and basic security headers. Node 22 is pinned through `engines`.

**Without a backend** (no `REACT_APP_API_URL`), the build runs a **browser demo**: workloads fill a simulated queue in the visitor's tab, and analyses replay three results recorded from the real engine and ML explainers (`src/services/demoScenarios.json`). The top bar shows **Browser demo** and every result is labelled simulated. State survives refreshes for the tab session.

**With a backend**, set `REACT_APP_API_URL` to the public API URL in the Vercel project's environment variables and redeploy (Create React App inlines it at build time). Add the Vercel domain to the API's `ALLOWED_ORIGIN`, or the browser will block requests.

| Variable | Effect |
|---|---|
| unset | Browser demo |
| `REACT_APP_API_URL=https://api.example.com` | Real API (a trailing `/` or `/api` is ignored) |
| `REACT_APP_DEMO=true` | Force the browser demo even with an API URL |

## Design

Datadog-style workspace (navy navigation, light data canvas) with iOS-style details: system font, sheet dialogs, segmented controls, a bottom tab bar on phones, and motion that respects `prefers-reduced-motion`.

- `src/styles/tokens.css`: colours, type, radii, shadows, motion
- `src/styles/base.css`: buttons, cards, badges, forms, tables, sheets
- `src/styles/shell.css`, `pages.css`, `site.css`: app shell, app pages, public site

Charts use one brand-blue series; targets and thresholds are dashed grey reference lines. Status colours always come with an icon or label.

## Deploying to Vercel

1. Import the repository and set the project root to `dashboard/`. `vercel.json` sets the build and the SPA rewrite so deep links such as `/analysis` work.
2. Set `REACT_APP_API_URL` to the public URL of the Go API.
3. On the API, add the Vercel domain to `ALLOWED_ORIGIN` (comma-separated), or the browser will block requests (CORS).

## Build

```bash
npm run build  
```

Docker:
```bash
docker build \
  --build-arg REACT_APP_API_URL=https://your-api-url \
  -f Dockerfile -t rootlens-dashboard .
docker run -p 3000:3000 rootlens-dashboard
```

## Stack

- React 19
- React Router 7
- Recharts (metrics graphs)
- Served by `serve` on port 3000

## Project Structure

```
dashboard/
├── src/
│   ├── components/     # Pages; ui/ (primitives, icons, logo); site/ (public layout)
│   ├── context/        # Health polling shared by the app shell
│   ├── hooks/          # usePolling
│   ├── lib/            # Display vocabulary for API values
│   ├── services/       # API client (api.js)
│   ├── styles/         # Design tokens and stylesheets
│   └── App.js          # Router + layout
├── public/
└── Dockerfile
```
