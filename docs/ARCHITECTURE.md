# Architecture

## System Diagram

```
  [Browser / PWA Client]
      │  HTTPS (/api/*) & WSS (/ws?matchId=demo&since=N)
      ▼
  [Nginx Reverse Proxy :8080]
      ├──► [API Instance 1 :3001] ◄──┐
      └──► [API Instance 2 :3002] ◄──┼── Redis Pub/Sub (match:<id>) & Lock
                                     │
      ┌──────────────────────────────┘
      ▼
  [Postgres 16] (users, matches, balls, predictions, chat_messages, innings_summaries, push_subscriptions)
```

## Data Model (`server/migrations/001_init.sql`)
- `users`: `id`, `email` (unique), `password_hash`, `name`, `role` (`fan` | `admin`).
- `matches`: `id`, `title`, `team_a`, `team_b`, `overs_per_innings`, `status`, `current_innings`, `generation`, `next_seq`, `target_runs`.
- `balls`: `id`, `match_id`, `generation`, `seq` (unique per `match_id`), `innings`, `over_num`, `ball_in_over`, `batter`, `non_striker`, `bowler`, `runs_bat`, `extras`, `extra_type`, `wicket`, `wicket_kind`, `player_out`, `legal`, `commentary`.
- `predictions`: `id`, `match_id`, `generation`, `user_id`, `innings`, `over_num`, `bucket`, `points`, `scored_at` — unique `(match_id, generation, user_id, innings, over_num)`.
- `chat_messages`: `id`, `match_id`, `user_id`, `user_name`, `text`, `created_at`.
- `innings_summaries`: `id`, `match_id`, `generation`, `innings`, `summary`, `highlights` (JSONB).
- `push_subscriptions`: `id`, `user_id`, `endpoint` (unique), `p256dh`, `auth`.

## Message Flow (New Ball)
1. Simulator (holding `simulator:demo:lock`) or Admin calls `recordBallAndBroadcast` in `server/src/matchService.ts`.
2. Inside a Postgres transaction, `matches.next_seq` is locked (`FOR UPDATE`) and incremented; the ball is inserted.
3. `wsHub.broadcast` publishes `{ type: "ball", ... }` to Redis channel `match:<id>` (or in-memory bus).
4. Every API instance subscribed to `match:<id>` fans out the message to its connected WebSocket clients.
5. Asynchronously (off the critical path):
   - If the over completed or innings ended, predictions are scored idempotently (`WHERE scored_at IS NULL`) and `leaderboard` is broadcast.
   - `generateBallCommentary` generates 1-line commentary, updates `balls.commentary`, and broadcasts `{ type: "commentary", seq, text }`.
   - On wicket, `pushService.notifyWicket` sends Web Push alerts to subscribers.
   - On innings end, `generateInningsSummary` stores and broadcasts `innings_summary`.
