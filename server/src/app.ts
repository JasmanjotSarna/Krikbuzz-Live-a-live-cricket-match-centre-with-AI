import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Database } from './db.js';
import type { PubSubBus } from './pubsub.js';
import type { WsHub } from './wsHub.js';
import type { PushService } from './push.js';
import type { SimulatorController } from './simulator.js';
import {
  hashPassword,
  requireAdmin,
  requireAuth,
  seedAdmin,
  signToken,
  verifyPassword,
} from './auth.js';
import { AppError, errorHandler } from './errors.js';
import { askTheMatch, moderateChatMessage } from './llm.js';
import {
  ensureDemoMatch,
  getCurrentGenerationBalls,
  getLeaderboard,
  getMatch,
  recordBallAndBroadcast,
} from './matchService.js';
import { sanitizeChatText } from './moderation.js';
import { createPushService } from './push.js';
import { createPubSubBus } from './pubsub.js';
import { SlidingWindowRateLimiter } from './rateLimit.js';
import { computeMatchStats, computeScore } from './scoring.js';
import { createSimulator } from './simulator.js';
import { createWsHub, mapBallRow } from './wsHub.js';
import type { ChatMessage, Role, User } from './types.js';

export interface AppContext {
  app: express.Express;
  server: http.Server;
  db: Database;
  pubsub: PubSubBus;
  wsHub: WsHub;
  pushService: PushService;
  simulator: SimulatorController;
  rateLimiter: SlidingWindowRateLimiter;
  close(): Promise<void>;
}

const signupSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(50),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

const chatSchema = z.object({
  text: z.string().min(1).max(500),
});

const askSchema = z.object({
  question: z.string().trim().min(1).max(500),
});

const simulateSchema = z
  .object({
    action: z.enum(['start', 'stop', 'speed', 'ball']).optional().default('ball'),
    intervalMs: z.number().int().min(250).max(30000).optional(),
    ball: z
      .object({
        runs_bat: z.number().int().min(0).max(6).optional(),
        extras: z.number().int().min(0).max(5).optional(),
        extra_type: z.enum(['wide', 'no-ball', 'bye', 'leg-bye', 'none']).optional(),
        wicket: z.boolean().optional(),
        wicket_kind: z.string().max(40).nullable().optional(),
        legal: z.boolean().optional(),
      })
      .optional(),
  })
  .optional()
  .default({ action: 'ball' });

const pushSubSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export async function createApp(
  db: Database,
  config: AppConfig
): Promise<AppContext> {
  await ensureDemoMatch(db);
  await seedAdmin(db, config.adminEmail, config.adminPassword);

  const pubsub = await createPubSubBus(config.redisUrl);
  const app = express();
  const server = http.createServer(app);
  const wsHub = createWsHub(server, db, pubsub, config.instanceId);
  const pushService = createPushService(db, config);
  const simulator = createSimulator(db, pubsub, wsHub, pushService, config);
  const rateLimiter = new SlidingWindowRateLimiter(5, 10_000);

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(','),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '64kb' }));

  const authMiddleware = requireAuth(config.jwtSecret);

  // Health check (unauthenticated)
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Auth routes
  app.post('/api/auth/signup', async (req, res, next) => {
    try {
      const body = signupSchema.parse(req.body);
      const email = body.email.trim().toLowerCase();
      const existing = await db.query<{ id: string }>(
        'SELECT id FROM users WHERE email = $1',
        [email]
      );
      if (existing.rows.length > 0) {
        throw new AppError(409, 'Email already registered');
      }

      const id = crypto.randomUUID();
      const passwordHash = await hashPassword(body.password);
      const role: Role = 'fan';
      await db.query(
        'INSERT INTO users (id, email, password_hash, name, role) VALUES ($1, $2, $3, $4, $5)',
        [id, email, passwordHash, body.name, role]
      );

      const user: User = { id, email, name: body.name, role };
      const token = signToken(user, config.jwtSecret, config.jwtExpiresIn);
      res.status(201).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const body = loginSchema.parse(req.body);
      const email = body.email.trim().toLowerCase();
      const result = await db.query<{
        id: string;
        email: string;
        password_hash: string;
        name: string;
        role: Role;
      }>('SELECT id, email, password_hash, name, role FROM users WHERE email = $1', [
        email,
      ]);

      if (result.rows.length === 0) {
        throw new AppError(401, 'Invalid email or password');
      }

      const row = result.rows[0];
      const valid = await verifyPassword(body.password, row.password_hash);
      if (!valid) {
        throw new AppError(401, 'Invalid email or password');
      }

      const user: User = {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
      };
      const token = signToken(user, config.jwtSecret, config.jwtExpiresIn);
      res.json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  // Protected API routes
  app.get('/api/matches', authMiddleware, async (_req, res, next) => {
    try {
      const result = await db.query<Record<string, unknown>>(
        'SELECT * FROM matches ORDER BY created_at ASC'
      );
      res.json({ matches: result.rows });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/matches/:id', authMiddleware, async (req, res, next) => {
    try {
      const match = await getMatch(db, String(req.params.id));
      if (!match) {
        throw new AppError(404, 'Match not found');
      }
      const balls = await getCurrentGenerationBalls(db, match.id, match.generation);
      const innings1 = computeScore(balls, 1);
      const innings2 = computeScore(balls, 2);
      const summariesRes = await db.query<Record<string, unknown>>(
        'SELECT * FROM innings_summaries WHERE match_id = $1 AND generation = $2 ORDER BY innings ASC',
        [match.id, match.generation]
      );
      res.json({
        match,
        scoreboard: {
          currentInnings: match.current_innings,
          innings1,
          innings2,
        },
        summaries: summariesRes.rows,
        simulator: {
          running: simulator.isRunning(),
          intervalMs: simulator.getIntervalMs(),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/matches/:id/balls', authMiddleware, async (req, res, next) => {
    try {
      const match = await getMatch(db, String(req.params.id));
      if (!match) {
        throw new AppError(404, 'Match not found');
      }
      const sinceRaw = req.query.since;
      const since =
        sinceRaw !== undefined && !Number.isNaN(Number(sinceRaw)) ? Number(sinceRaw) : 0;

      const result = await db.query<Record<string, unknown>>(
        'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
        [match.id, since]
      );
      res.json({ balls: result.rows.map(mapBallRow) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/matches/:id/predictions', authMiddleware, async (req, res, next) => {
    try {
      const match = await getMatch(db, String(req.params.id));
      if (!match) {
        throw new AppError(404, 'Match not found');
      }
      const body = predictionSchema.parse(req.body);
      const userId = req.user!.id;

      if (body.over > match.overs_per_innings) {
        throw new AppError(400, 'Over exceeds match overs');
      }

      // Check if over is already locked (first ball of this innings/over already bowled)
      const bowledRes = await db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM balls
         WHERE match_id = $1 AND generation = $2 AND innings = $3 AND over_num = $4`,
        [match.id, match.generation, body.innings, body.over]
      );
      if (Number(bowledRes.rows[0]?.cnt || 0) > 0 || body.innings < match.current_innings) {
        throw new AppError(409, 'Over is already locked for predictions');
      }

      const id = crypto.randomUUID();
      const inserted = await db.query<Record<string, unknown>>(
        `INSERT INTO predictions (id, match_id, generation, user_id, innings, over_num, bucket)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [id, match.id, match.generation, userId, body.innings, body.over, body.bucket]
      );

      const row = inserted.rows[0];
      res.status(201).json({
        prediction: {
          id: String(row.id),
          match_id: String(row.match_id),
          generation: Number(row.generation),
          user_id: String(row.user_id),
          innings: Number(row.innings),
          over: Number(row.over_num),
          bucket: row.bucket,
          points: row.points,
          created_at: row.created_at,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/matches/:id/leaderboard', authMiddleware, async (req, res, next) => {
    try {
      const match = await getMatch(db, String(req.params.id));
      if (!match) {
        throw new AppError(404, 'Match not found');
      }
      const leaderboard = await getLeaderboard(db, match.id);
      res.json({ leaderboard });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/matches/:id/chat', authMiddleware, async (req, res, next) => {
    try {
      const match = await getMatch(db, String(req.params.id));
      if (!match) {
        throw new AppError(404, 'Match not found');
      }
      const rows = await db.query<Record<string, unknown>>(
        'SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT 50',
        [match.id]
      );
      const messages = rows.rows.reverse().map((r) => ({
        id: String(r.id),
        match_id: String(r.match_id),
        user_id: String(r.user_id),
        user_name: String(r.user_name),
        text: String(r.text),
        created_at:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      }));
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/matches/:id/chat', authMiddleware, async (req, res, next) => {
    try {
      const match = await getMatch(db, String(req.params.id));
      if (!match) {
        throw new AppError(404, 'Match not found');
      }

      const body = chatSchema.parse(req.body);
      const user = req.user!;

      const rate = rateLimiter.check(`${match.id}:${user.id}`);
      if (!rate.allowed) {
        throw new AppError(429, 'Chat rate limit exceeded. Please slow down.', {
          retryAfterSeconds: rate.retryAfterSeconds,
        });
      }

      const sanitized = sanitizeChatText(body.text);
      if (!sanitized) {
        throw new AppError(400, 'Message cannot be empty');
      }

      const mod = await moderateChatMessage(config.geminiApiKey, sanitized);
      if (!mod.allowed) {
        throw new AppError(422, mod.reason || 'Message rejected by moderation');
      }

      const id = crypto.randomUUID();
      const inserted = await db.query<Record<string, unknown>>(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, text)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [id, match.id, user.id, user.name, sanitized]
      );

      const r = inserted.rows[0];
      const message: ChatMessage = {
        id: String(r.id),
        match_id: String(r.match_id),
        user_id: String(r.user_id),
        user_name: String(r.user_name),
        text: String(r.text),
        created_at:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      };

      await wsHub.broadcast(match.id, {
        type: 'chat',
        matchId: match.id,
        message,
      });

      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/matches/:id/ask', authMiddleware, async (req, res, next) => {
    try {
      const match = await getMatch(db, String(req.params.id));
      if (!match) {
        throw new AppError(404, 'Match not found');
      }
      const body = askSchema.parse(req.body);
      const balls = await getCurrentGenerationBalls(db, match.id, match.generation);
      const stats = computeMatchStats(match, balls);
      const answer = await askTheMatch(config.geminiApiKey, body.question, stats);
      res.json({ answer });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/matches/:id/simulate',
    authMiddleware,
    requireAdmin,
    async (req, res, next) => {
      try {
        const match = await getMatch(db, String(req.params.id));
        if (!match) {
          throw new AppError(404, 'Match not found');
        }
        const body = simulateSchema.parse(req.body);

        if (body.action === 'start') {
          if (body.intervalMs) simulator.setIntervalMs(body.intervalMs);
          simulator.start();
          return res.json({
            status: 'started',
            running: simulator.isRunning(),
            intervalMs: simulator.getIntervalMs(),
          });
        }
        if (body.action === 'stop') {
          simulator.stop();
          return res.json({
            status: 'stopped',
            running: simulator.isRunning(),
            intervalMs: simulator.getIntervalMs(),
          });
        }
        if (body.action === 'speed') {
          if (body.intervalMs) simulator.setIntervalMs(body.intervalMs);
          return res.json({
            status: 'updated',
            running: simulator.isRunning(),
            intervalMs: simulator.getIntervalMs(),
          });
        }

        // Default: bowl one ball (optionally scripted)
        const ball = await simulator.bowlOneBall(match.id, body.ball);
        return res.json({ status: 'bowled', ball });
      } catch (err) {
        next(err);
      }
    }
  );

  // Admin helper for custom scripted ball insertion in tests/admin
  app.post(
    '/api/matches/:id/balls',
    authMiddleware,
    requireAdmin,
    async (req, res, next) => {
      try {
        const match = await getMatch(db, String(req.params.id));
        if (!match) {
          throw new AppError(404, 'Match not found');
        }
        const schema = z.object({
          innings: z.number().int().min(1).max(2),
          over: z.number().int().min(1).max(50),
          ball_in_over: z.number().int().min(1).max(6),
          batter: z.string().min(1),
          non_striker: z.string().optional().default(''),
          bowler: z.string().min(1),
          runs_bat: z.number().int().min(0).max(6).default(0),
          extras: z.number().int().min(0).max(5).default(0),
          extra_type: z.enum(['wide', 'no-ball', 'bye', 'leg-bye', 'none']).default('none'),
          wicket: z.boolean().default(false),
          wicket_kind: z.string().nullable().optional(),
          player_out: z.string().nullable().optional(),
          legal: z.boolean().default(true),
        });
        const body = schema.parse(req.body);
        const result = await recordBallAndBroadcast(db, wsHub, pushService, config, {
          matchId: match.id,
          ...body,
        });
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Push notifications
  app.get('/api/push/vapid-public-key', authMiddleware, (_req, res) => {
    res.json({ publicKey: pushService.publicKey });
  });

  app.post('/api/push/subscribe', authMiddleware, async (req, res, next) => {
    try {
      const body = pushSubSchema.parse(req.body);
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_id = EXCLUDED.user_id`,
        [id, req.user!.id, body.endpoint, body.keys.p256dh, body.keys.auth]
      );
      res.status(201).json({ subscribed: true });
    } catch (err) {
      next(err);
    }
  });

  // Serve built client in production if present
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        return next();
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);

  return {
    app,
    server,
    db,
    pubsub,
    wsHub,
    pushService,
    simulator,
    rateLimiter,
    async close() {
      simulator.stop();
      await wsHub.close();
      await pubsub.close();
      await db.close();
    },
  };
}
