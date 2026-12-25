# Architecture Decisions

1. **Monotonic `seq` across infinite demo match loops (`generation` column)**
   - **Context:** The `demo` match must run forever and reset when completed, while `seq` must remain strictly monotonic so reconnecting clients never see a decrease.
   - **Decision:** `matches` stores `generation` (starts at 1) and `next_seq` (starts at 1). When a match finishes, `generation` increments and `current_innings` resets to `1`, while `next_seq` continues incrementing. `computeScore` and `computeMatchStats` filter balls by `match.generation`.

2. **Transactional `seq` allocation via `SELECT ... FOR UPDATE`**
   - **Context:** Concurrent or multi-instance ball writes must produce gapless, unique `(match_id, seq)` values.
   - **Decision:** `recordBallAndBroadcast` locks the `matches` row inside a Postgres transaction (`SELECT * FROM matches WHERE id = $1 FOR UPDATE`), reads `next_seq`, increments it, and inserts the ball atomically.

3. **Zero-dependency embedded Postgres (`@electric-sql/pglite`) fallback**
   - **Context:** Automated tests and local development without Docker still need real PostgreSQL SQL semantics, transactions, `FOR UPDATE`, and `23505` unique constraint errors.
   - **Decision:** `server/src/db.ts` uses `pg.Pool` whenever `DATABASE_URL` is provided and falls back to `@electric-sql/pglite` when `DATABASE_URL` is unset.

4. **Single-instance vs multi-instance Pub/Sub & Simulator Leader Election**
   - **Context:** `docker-compose.yml` runs two backend instances (`api-1`, `api-2`), while single-instance mode must work without Redis.
   - **Decision:** `server/src/pubsub.ts` uses `ioredis` pub/sub (`match:<id>`) + `SET NX PX` lock (`simulator:demo:lock`) when `REDIS_URL` is set, and falls back to an in-process `EventEmitter` + local lock map when `REDIS_URL` is unset.

5. **AI Grounding, Model Selection & Deterministic Fallbacks (`server/src/llm.ts`)**
   - **Context:** `gemini-2.0-flash` returned `404 NotFound` and `gemini-flash-latest` hit a 20 RPD free-tier cap; Gemini API keys may also be absent or calls may time out, and AI must never invent match stats.
   - **Decision:** Try Flash Lite models in order (`gemini-flash-lite-latest`, `gemini-3.1-flash-lite`, `gemini-3.5-flash-lite`) on `generativelanguage.googleapis.com/v1beta`, failing over on 404/429. Commentary runs asynchronously after ball broadcast with a 5 s timeout and falls back to `deterministicCommentary`. Ask the Match uses deterministic handlers for common queries, passes only `CompactMatchStats` JSON to Gemini (6 s timeout), and runs `verifyNumbersGrounded` to reject any response containing numbers not present in the stats JSON.

6. **Watcher-Gated AI Commentary & 60 s Circuit Breaker (`server/src/wsHub.ts`, `server/src/llm.ts`)**
   - **Context:** The 24/7 simulator bowls every 2.5 s, which quickly exhausts free-tier Gemini daily quotas if LLM commentary is generated when nobody is watching.
   - **Decision:** Before calling Gemini for ball commentary, the server checks connected WebSocket watchers across all instances (`match:<id>:clients:<instanceId>` keys with 15 s TTL in Redis, or local hub count without Redis). Unwatched balls store deterministic template commentary immediately so `GET /balls` and replay remain complete. On any `429`, an in-process circuit breaker pauses Gemini calls for 60 s. *Trade-off:* balls bowled with zero connected watchers get template lines.

7. **1-indexed `over` in DB and Predictions**
   - **Context:** Over predictions target Over 1, Over 2, ..., Over 20.
   - **Decision:** `balls.over_num` and `predictions.over_num` are 1-indexed (`1..overs_per_innings`), while `computeScore` formats completed overs in standard cricket notation `O.B` (`Math.floor(legalBalls/6).legalBalls%6`).
