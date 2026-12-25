# Krikbuzz Live

Real-time cricket match centre with AI commentary, grounded match Q&A, over-bucket predictions, moderated fan chat, and PWA offline support.

## Architecture Overview

- **Backend (`/server`)**: Node 20 + TypeScript, Express, `ws` WebSocket hub, Postgres (`pg` with automatic PGlite fallback when `DATABASE_URL` is unset), Redis pub/sub (`ioredis` with in-memory fallback when `REDIS_URL` is unset), Zod validation, JWT + bcrypt auth, `web-push`, and Gemini Flash (`llm.ts`).
- **Frontend (`/client`)**: React + Vite + TypeScript PWA (`vite-plugin-pwa`), mobile-first responsive UI (360px+), `aria-live` accessibility, offline scorecard caching.
- **Infra**: `docker-compose.yml` with Postgres 16, Redis 7, 2 backend instances (`api-1`, `api-2`), and Nginx reverse proxy with WebSocket upgrade support.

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

- `PORT` (default `3001`)
- `DATABASE_URL` (Postgres connection string; Neon/Supabase/Docker)
- `REDIS_URL` (Redis connection string; optional in single-instance mode)
- `JWT_SECRET` (required in production)
- `GEMINI_API_KEY` (optional; deterministic template fallbacks are used when missing)
- `ADMIN_EMAIL`, `ADMIN_PASSWORD` (seeded on boot)
- `CORS_ORIGIN` (default `*`)
- `RUN_SIMULATOR` (`true` by default)
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (optional for Web Push wicket alerts)

## Running Tests & Load Test

```bash
cd server
npm test
npm run load-test
```

- `npm test` runs Vitest unit tests (scoring, bucket maths, rate limiter, grounding, moderation) and Supertest + real WebSocket contract tests.
- `npm run load-test` opens 50 concurrent WebSocket clients, bowls balls, asserts every client receives every ball within 1000 ms, and verifies gapless reconnect replay with `since`.

## Deployment

### Render (Blueprint)
1. Push this repository to GitHub.
2. In Render, choose **New -> Blueprint** and select `render.yaml`.
3. Set `ADMIN_PASSWORD`, and optionally `GEMINI_API_KEY` and `REDIS_URL` (e.g., Upstash).
4. Render builds `/client` and `/server`, serves the SPA and API/WS from one origin, and runs SQL migrations on boot.
