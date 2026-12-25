# Technical Walkthrough

## 1. How a reconnecting fan gets missed balls
- **Client side (`client/src/App.tsx`)**: The client tracks `lastSeqRef.current` for the highest `seq` received and ignores any incoming ball with `seq <= lastSeqRef.current`. On socket close, it schedules a reconnect using exponential backoff (`500 * 2^attempt`, capped at 15 s) plus random jitter (`0..400 ms`), connecting to `/ws?matchId=demo&since=<lastSeq>`.
- **Server side (`server/src/wsHub.ts`)**: When a client connects to `/ws?matchId=<id>&since=N`:
  1. The socket is registered in `matchClients` with `replaying = true` and an empty `liveBuffer: WsMessage[]`. Any live pub/sub events arriving for that match during replay are appended to `liveBuffer`.
  2. The server queries Postgres: `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC` and sends each missed ball, updating `client.lastSentSeq`.
  3. Once DB replay finishes, `client.replaying` is set to `false` and `liveBuffer` is flushed through `deliverToClient`, which drops any ball with `seq <= client.lastSentSeq`.
- **HTTP catch-up fallback**: `GET /api/matches/:id/balls?since=<seq>` (`server/src/app.ts`) runs the exact same ordered query.

## 2. How the AI is stopped from inventing stats
- **Ball Commentary (`generateBallCommentary` in `server/src/llm.ts`)**: Receives only that single ball's fields (`over`, `batter`, `bowler`, `runs_bat`, `extras`, `extra_type`, `wicket`) and the current `ScoreSnapshot` (`runs/wickets`, `overs`, `innings`). The prompt explicitly forbids adding any facts not in the JSON, and falls back to `deterministicCommentary` if the 3 s timeout expires or `GEMINI_API_KEY` is unset.
- **Ask the Match (`askTheMatch` in `server/src/llm.ts`)**:
  1. `deterministicAskAnswer` handles common queries (top scorer, run rate, wickets, current score, boundaries/extras) directly from `computeMatchStats` (`server/src/scoring.ts`) and immediately refuses out-of-scope questions (weather, future predictions, opinions) with `"I can only answer from this match's recorded data."`.
  2. For open-ended questions sent to Gemini (6 s timeout), the prompt supplies only `CompactMatchStats` JSON.
  3. `verifyNumbersGrounded(answer, stats)` extracts every numeric token from the AI's reply and verifies each exists in `collectAllowedNumbers(stats)`; if any ungrounded number appears, the reply is discarded and replaced with the deterministic answer.

## 3. What breaks first at 100,000 fans (and mitigations)
1. **Per-instance WebSocket memory & event-loop fan-out**: Serializing and writing 100k `ws.send()` calls from one Node event loop will exceed 1 s latency and exhaust memory/file descriptors.
   - *Mitigation*: Horizontally scale stateless WS edge nodes behind L4/L7 load balancing, shard connections by `matchId`, serialize each outbound JSON frame once per message (instead of per socket), and enable `perMessageDeflate` selectively or batch non-critical updates.
2. **Thundering herd on Postgres during mass reconnects**: If 100k fans drop and reconnect simultaneously, 100k `SELECT * FROM balls WHERE match_id = $1 AND seq > $2` queries will saturate Postgres connections and CPU.
   - *Mitigation*: Maintain an in-memory / Redis ring buffer (or sorted set `ZRANGEBYSCORE`) of recent balls per match so 99% of reconnects never hit Postgres; pair with jittered client backoff and Postgres read replicas.
3. **Chat & prediction write contention**: High-frequency `INSERT`s into `chat_messages` and `predictions` compete with `balls` writes.
   - *Mitigation*: Decouple chat into a separate service/store, move rate limiting to Redis (`INCR`/`EXPIRE` or Lua sliding window), and batch-flush prediction scoring.
4. **Gemini API rate limits**: Generating AI responses per fan question or per ball across many matches hits free-tier RPM/TPM quotas.
   - *Mitigation*: Generate commentary once per ball on the leader and broadcast the cached result to all 100k fans; cache common `ask` answers per `(match_id, seq, normalized_question)` in Redis.
