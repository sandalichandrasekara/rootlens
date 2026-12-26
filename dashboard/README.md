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

Create React App inlines this at build time. Set it in `.env.local` for development, as a Docker build argument, or in the Vercel project's environment variables.

## Pages

| Page | Route | Description |
|------|-------|-------------|
| Landing | `/` | Project overview |
| Dashboard | `/dashboard` | Component health (Kubernetes, RabbitMQ, ML) and latest diagnosis |
| Live Metrics | `/metrics` | Queue depth, ready vs desired pods, message rate; refreshes every 2s |
| RCA Results | `/analysis` | Run analysis; root cause, measured delays, sub-cause, confidence breakdown |
| Workload Generator | `/workload` | Publish a message spike to trigger KEDA scaling |

Results computed without a connected cluster are labelled **Simulated data** (`data_source: "simulated"` in the API response).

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
- Recharts (metrics graphs)
- Served by `serve` on port 3000

## Project Structure

```
dashboard/
├── src/
│   ├── components/     # Pages and reusable UI components
│   ├── services/       # API client (api.js)
│   └── App.js          # Router + layout
├── public/
└── Dockerfile
```
