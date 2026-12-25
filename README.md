# Krikbuzz Live

Real-time cricket match centre with AI commentary, grounded match Q&A, over-bucket predictions, moderated fan chat, and PWA offline support.

## Live Deployment

- **Public URL:** https://shimmering-contentment-production.up.railway.app
- **Demo Fan Access:** Sign up for a new fan account directly in the UI (or via `POST /api/auth/signup`), which creates a `fan` role user immediately.
- **Admin Access:** Log in with `ADMIN_EMAIL` (configured as `admin@krikbuzz.live` in Railway) and the `ADMIN_PASSWORD` set in the Railway service environment variables (admin credentials are seeded/synced on boot from env and never committed to the repository).

## Architecture Overview

- **Backend (`/server`)**: Node 20 + TypeScript, Express, `ws` WebSocket hub, Postgres (`pg` with automatic PGlite fallback when `DATABASE_URL` is unset), Redis pub/sub (`ioredis` with in-memory fallback when `REDIS_URL` is unset), Zod validation, JWT + bcrypt auth, `web-push`, and Gemini Flash (`llm.ts`).
- **Frontend (`/client`)**: React + Vite + TypeScript PWA (`vite-plugin-pwa`), mobile-first responsive UI (360px+), `aria-live` accessibility, offline scorecard caching.
- **Infra**: `docker-compose.yml` for local multi-instance dev (Postgres 16, Redis 7, `api-1`, `api-2`, Nginx). Production target is **Railway** (backend serving the built client from the same origin, plus Railway Postgres and Railway Redis plugins).

## Quick Start (Local, Zero External Dependencies)

```bash
# 1. Server (uses embedded PGlite if DATABASE_URL is unset, in-memory pubsub if REDIS_URL is unset)
cd server
npm install
npm run dev

# 2. Client (in a second terminal)
cd client
npm install
npm run dev
```

Open `http://localhost:5173`. Sign up as a fan, or log in as admin using `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env` (defaults: `admin@krikbuzz.live` / `admin1234`).

## Run with Docker Compose (2 Backend Instances + Postgres + Redis + Nginx)

```bash
cp .env.example .env
docker compose up --build
```

The app is served behind Nginx on `http://localhost:8080` (with `api-1` on `:3001` and `api-2` on `:3002`). Redis pub/sub (`match:<id>`) synchronizes balls, commentary, chat, and leaderboard updates across both instances, while Redis distributed lock (`simulator:demo:lock`) ensures only one instance bowls for the `demo` match.

## Environment Variables

See [`.env.example`](.env.example):

- `PORT` (automatically injected by Railway; defaults to `3001` locally)
- `DATABASE_URL` (Railway Postgres connection string)
- `REDIS_URL` (Railway Redis connection string; optional in single-instance mode)
- `JWT_SECRET` (required in production)
- `GEMINI_API_KEY` (optional; deterministic template fallbacks are used when missing)
- `ADMIN_EMAIL`, `ADMIN_PASSWORD` (seeded on boot)
- `CORS_ORIGIN` (default `*`)
- `RUN_SIMULATOR` (`true` by default; set `false` on secondary replicas if not using Redis lock)
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (optional for Web Push wicket alerts)

## Running Tests & Load Test

```bash
cd server
npm test
npm run load-test
```

- `npm test` runs Vitest unit tests (scoring, bucket maths, rate limiter, grounding, moderation) and Supertest + real WebSocket contract tests.
- `npm run load-test` opens 50 concurrent WebSocket clients, bowls balls, asserts every client receives every ball within 1000 ms, and verifies gapless reconnect replay with `since`.

## Deployment on Railway

Everything runs on **Railway** (no Vercel, no Supabase) so WebSockets and the always-on demo simulator stay connected on one public origin (`/api/*`, `/ws`, and the built React PWA):

1. Push this repository to GitHub.
2. In the [Railway Dashboard](https://railway.app), click **New Project -> Deploy from GitHub repo** and select this repository. Railway detects `Dockerfile` and `railway.json` automatically (healthcheck at `/api/health`).
3. Click **+ New -> Database -> Add PostgreSQL** to attach the Railway Postgres plugin.
4. Click **+ New -> Database -> Add Redis** to attach the Railway Redis plugin.
5. Open your backend service **Variables** tab and set:
   - `NODE_ENV=production`
   - `DATABASE_URL=${{Postgres.DATABASE_URL}}`
   - `REDIS_URL=${{Redis.REDIS_URL}}`
   - `JWT_SECRET=<generate a 32+ char random secret>`
   - `ADMIN_EMAIL=admin@krikbuzz.live`
   - `ADMIN_PASSWORD=<strong password>`
   - `RUN_SIMULATOR=true`
   - `GEMINI_API_KEY=<optional Gemini key>`
   - `CORS_ORIGIN=*`
6. In **Settings -> Networking**, click **Generate Domain** to get your public `https://<app>.up.railway.app` URL.
7. **Multi-instance (G1) on Railway:** Increase service replicas to 2 (or deploy a second service from the same image sharing `DATABASE_URL` and `REDIS_URL`). Only one instance will hold the Redis lock `simulator:demo:lock` (or set `RUN_SIMULATOR=false` on the second service), while both share events over Redis pub/sub `match:<id>`.
8. **Verify `wss://` on the deployed URL:**
   ```bash
   cd server
   TARGET_URL=https://<your-app>.up.railway.app ADMIN_EMAIL=admin@krikbuzz.live ADMIN_PASSWORD=<your-password> npm run load-test
   ```
