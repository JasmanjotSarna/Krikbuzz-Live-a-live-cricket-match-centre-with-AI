import crypto from 'node:crypto';
import type { Database } from './db.js';
import type { WsHub } from './wsHub.js';
import type { PushService } from './push.js';
import type { AppConfig } from './config.js';
import type {
  Ball,
  Bucket,
  ExtraType,
  InningsSummary,
  LeaderboardEntry,
  Match,
} from './types.js';
import { computeMatchStats, computeScore, scorePredictionBucket } from './scoring.js';
import { generateBallCommentary, generateInningsSummary } from './llm.js';
import { mapBallRow } from './wsHub.js';
import { logger } from './logger.js';

export interface NewBallInput {
  matchId: string;
  innings: number;
  over: number;
  ball_in_over: number;
  batter: string;
  non_striker: string;
  bowler: string;
  runs_bat: number;
  extras: number;
  extra_type: ExtraType;
  wicket: boolean;
  wicket_kind?: string | null;
  player_out?: string | null;
  legal: boolean;
}

let lastCommentaryMode: 'ai' | 'template' | null = null;

export async function ensureDemoMatch(db: Database): Promise<void> {
  const existing = await db.query<{ id: string }>(
    "SELECT id FROM matches WHERE id = 'demo'"
  );
  if (existing.rows.length > 0) return;

  await db.query(
    `INSERT INTO matches (id, title, team_a, team_b, overs_per_innings, status, current_innings, generation, next_seq)
     VALUES ('demo', 'Mumbai Mavericks vs Bengaluru Blasters', 'Mumbai Mavericks', 'Bengaluru Blasters', 20, 'live', 1, 1, 1)
     ON CONFLICT (id) DO NOTHING`
  );
  logger.info('Seeded demo match');
}

export async function getMatch(db: Database, matchId: string): Promise<Match | null> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM matches WHERE id = $1',
    [matchId]
  );
  if (res.rows.length === 0) return null;
  const r = res.rows[0];
  return {
    id: String(r.id),
    title: String(r.title),
    team_a: String(r.team_a),
    team_b: String(r.team_b),
    overs_per_innings: Number(r.overs_per_innings),
    status: r.status as Match['status'],
    current_innings: Number(r.current_innings),
    generation: Number(r.generation),
    next_seq: Number(r.next_seq),
    target_runs: r.target_runs !== null ? Number(r.target_runs) : null,
    created_at:
      r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  };
}

export async function getCurrentGenerationBalls(
  db: Database,
  matchId: string,
  generation: number
): Promise<Ball[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM balls WHERE match_id = $1 AND generation = $2 ORDER BY seq ASC',
    [matchId, generation]
  );
  return res.rows.map(mapBallRow);
}

export async function getLeaderboard(
  db: Database,
  matchId: string
): Promise<LeaderboardEntry[]> {
  const match = await getMatch(db, matchId);
  if (!match) return [];

  const res = await db.query<Record<string, unknown>>(
    `SELECT
       p.user_id,
       u.name,
       COALESCE(SUM(p.points), 0) AS total_points,
       COUNT(p.id) AS predictions_count,
       MIN(p.created_at) AS first_prediction_at
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.generation = $2
     GROUP BY p.user_id, u.name
     ORDER BY total_points DESC, first_prediction_at ASC`,
    [matchId, match.generation]
  );

  return res.rows.map((r) => ({
    user_id: String(r.user_id),
    name: String(r.name),
    total_points: Number(r.total_points),
    predictions_count: Number(r.predictions_count),
    first_prediction_at:
      r.first_prediction_at instanceof Date
        ? r.first_prediction_at.toISOString()
        : String(r.first_prediction_at),
  }));
}

export async function scoreOverPredictions(
  db: Database,
  matchId: string,
  generation: number,
  innings: number,
  over: number
): Promise<boolean> {
  const scoredCount = await db.withTransaction(async (tx) => {
    const overBallsRes = await tx.query<{ runs_bat: number; extras: number }>(
      `SELECT runs_bat, extras FROM balls
       WHERE match_id = $1 AND generation = $2 AND innings = $3 AND over_num = $4`,
      [matchId, generation, innings, over]
    );
    if (overBallsRes.rows.length === 0) return 0;

    const totalRuns = overBallsRes.rows.reduce(
      (sum, b) => sum + Number(b.runs_bat) + Number(b.extras),
      0
    );

    const pending = await tx.query<{ id: string; bucket: string }>(
      `SELECT id, bucket FROM predictions
       WHERE match_id = $1 AND generation = $2 AND innings = $3 AND over_num = $4 AND scored_at IS NULL
       FOR UPDATE`,
      [matchId, generation, innings, over]
    );

    if (pending.rows.length === 0) return 0;

    for (const pred of pending.rows) {
      const pts = scorePredictionBucket(pred.bucket as Bucket, totalRuns);
      await tx.query(
        'UPDATE predictions SET points = $1, scored_at = NOW() WHERE id = $2 AND scored_at IS NULL',
        [pts, pred.id]
      );
    }
    return pending.rows.length;
  });

  return scoredCount > 0;
}

export async function recordBallAndBroadcast(
  db: Database,
  wsHub: WsHub,
  pushService: PushService,
  config: AppConfig,
  input: NewBallInput
): Promise<{ ball: Ball; overCompleted: boolean; inningsEnded: boolean }> {
  const { ball, match, isFirstBallOfOver, overCompleted, inningsBalls } =
    await db.withTransaction(async (tx) => {
      const matchRes = await tx.query<Record<string, unknown>>(
        'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
        [input.matchId]
      );
      if (matchRes.rows.length === 0) {
        throw new Error(`Match ${input.matchId} not found`);
      }
      const mRow = matchRes.rows[0];
      const generation = Number(mRow.generation);
      const seq = Number(mRow.next_seq);

      await tx.query('UPDATE matches SET next_seq = next_seq + 1 WHERE id = $1', [
        input.matchId,
      ]);

      const priorOverCount = await tx.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM balls
         WHERE match_id = $1 AND generation = $2 AND innings = $3 AND over_num = $4`,
        [input.matchId, generation, input.innings, input.over]
      );
      const isFirst = Number(priorOverCount.rows[0]?.cnt || 0) === 0;

      const ballId = crypto.randomUUID();
      const inserted = await tx.query<Record<string, unknown>>(
        `INSERT INTO balls (
          id, match_id, generation, seq, innings, over_num, ball_in_over,
          batter, non_striker, bowler, runs_bat, extras, extra_type,
          wicket, wicket_kind, player_out, legal
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
        RETURNING *`,
        [
          ballId,
          input.matchId,
          generation,
          seq,
          input.innings,
          input.over,
          input.ball_in_over,
          input.batter,
          input.non_striker,
          input.bowler,
          input.runs_bat,
          input.extras,
          input.extra_type,
          input.wicket,
          input.wicket_kind || null,
          input.player_out || null,
          input.legal,
        ]
      );

      const innBallsRes = await tx.query<Record<string, unknown>>(
        `SELECT * FROM balls
         WHERE match_id = $1 AND generation = $2 AND innings = $3
         ORDER BY seq ASC`,
        [input.matchId, generation, input.innings]
      );

      const mappedInnBalls = innBallsRes.rows.map(mapBallRow);
      const overLegalCount = mappedInnBalls.filter(
        (b) => b.over === input.over && b.legal
      ).length;

      return {
        ball: mapBallRow(inserted.rows[0]),
        match: {
          id: String(mRow.id),
          title: String(mRow.title),
          team_a: String(mRow.team_a),
          team_b: String(mRow.team_b),
          overs_per_innings: Number(mRow.overs_per_innings),
          status: mRow.status as Match['status'],
          current_innings: Number(mRow.current_innings),
          generation,
          next_seq: seq + 1,
          target_runs: mRow.target_runs !== null ? Number(mRow.target_runs) : null,
          created_at: String(mRow.created_at),
        } satisfies Match,
        isFirstBallOfOver: isFirst,
        overCompleted: overLegalCount >= 6,
        inningsBalls: mappedInnBalls,
      };
    });

  // 1. Broadcast ball immediately
  await wsHub.broadcast(input.matchId, { type: 'ball', ...ball });

  // 2. Notify over locked if first ball of over
  if (isFirstBallOfOver) {
    await wsHub.broadcast(input.matchId, {
      type: 'over_locked',
      matchId: input.matchId,
      innings: ball.innings,
      over: ball.over,
    });
  }

  const score = computeScore(inningsBalls, ball.innings);
  const targetChased =
    ball.innings === 2 &&
    match.target_runs !== null &&
    score.runs >= match.target_runs;
  const inningsEnded =
    score.wickets >= 10 ||
    score.legalBalls >= match.overs_per_innings * 6 ||
    targetChased;

  // 3. Score predictions when over completes or innings ends
  if (overCompleted || inningsEnded) {
    const didScore = await scoreOverPredictions(
      db,
      input.matchId,
      match.generation,
      ball.innings,
      ball.over
    );
    if (didScore) {
      const lb = await getLeaderboard(db, input.matchId);
      await wsHub.broadcast(input.matchId, {
        type: 'leaderboard',
        matchId: input.matchId,
        leaderboard: lb,
      });
    }
  }

  // 4. Async AI commentary (never blocks live feed; skipped when no WS watchers)
  void (async () => {
    try {
      const watchers = await wsHub.hasWatchers(input.matchId);
      const { text, mode } = await generateBallCommentary(
        config.geminiApiKey,
        ball,
        {
          runs: score.runs,
          wickets: score.wickets,
          overs: score.overs,
          innings: ball.innings,
        },
        watchers
      );
      if (mode !== lastCommentaryMode) {
        lastCommentaryMode = mode;
        logger.info('Commentary mode switched', {
          matchId: input.matchId,
          mode,
          watchers,
        });
      }
      await db.query('UPDATE balls SET commentary = $1 WHERE id = $2', [text, ball.id]);
      await wsHub.broadcast(input.matchId, {
        type: 'commentary',
        matchId: input.matchId,
        seq: ball.seq,
        text,
      });
    } catch (err) {
      logger.warn('Async commentary failed', {
        ballId: ball.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();

  // 5. Async push notification on wicket
  if (ball.wicket) {
    void pushService.notifyWicket(
      input.matchId,
      `WICKET! ${match.title}`,
      `${ball.player_out || ball.batter} out (${ball.wicket_kind || 'out'})! ${score.runs}/${score.wickets} (${score.overs} ov)`
    );
  }

  // 6. Async innings summary if innings ended
  if (inningsEnded) {
    void (async () => {
      try {
        const allGenBalls = await getCurrentGenerationBalls(
          db,
          input.matchId,
          match.generation
        );
        const stats = computeMatchStats(match, allGenBalls);
        const { summary, highlights } = await generateInningsSummary(
          config.geminiApiKey,
          ball.innings,
          stats
        );
        const id = crypto.randomUUID();
        const res = await db.query<Record<string, unknown>>(
          `INSERT INTO innings_summaries (id, match_id, generation, innings, summary, highlights)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (match_id, generation, innings) DO NOTHING
           RETURNING *`,
          [id, input.matchId, match.generation, ball.innings, summary, JSON.stringify(highlights)]
        );
        if (res.rows.length > 0) {
          const row = res.rows[0];
          const item: InningsSummary = {
            id: String(row.id),
            match_id: String(row.match_id),
            generation: Number(row.generation),
            innings: Number(row.innings),
            summary: String(row.summary),
            highlights: Array.isArray(row.highlights)
              ? (row.highlights as string[])
              : JSON.parse(String(row.highlights)),
            created_at:
              row.created_at instanceof Date
                ? row.created_at.toISOString()
                : String(row.created_at),
          };
          await wsHub.broadcast(input.matchId, {
            type: 'innings_summary',
            matchId: input.matchId,
            summary: item,
          });
        }
      } catch (err) {
        logger.warn('Failed to generate innings summary', {
          matchId: input.matchId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  }

  return { ball, overCompleted, inningsEnded };
}
