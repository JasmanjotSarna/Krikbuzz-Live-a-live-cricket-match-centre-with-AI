import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import WebSocket from 'ws';
import { createDatabase, runMigrations } from '../src/db.js';
import { createApp, type AppContext } from '../src/app.js';
import type { AppConfig } from '../src/config.js';

let ctx: AppContext;
let baseUrl: string;
let wsBaseUrl: string;

const testConfig: AppConfig = {
  port: 0,
  nodeEnv: 'test',
  databaseUrl: undefined,
  redisUrl: undefined,
  jwtSecret: 'test-jwt-secret',
  jwtExpiresIn: '1h',
  geminiApiKey: undefined,
  adminEmail: 'admin@test.local',
  adminPassword: 'admin-password',
  corsOrigin: '*',
  runSimulator: false,
  instanceId: 'test-instance',
  vapidPublicKey: undefined,
  vapidPrivateKey: undefined,
  vapidSubject: 'mailto:admin@test.local',
  simulatorIntervalMs: 2500,
};

beforeAll(async () => {
  const db = await createDatabase(undefined);
  await runMigrations(db);
  ctx = await createApp(db, testConfig);
  await new Promise<void>((resolve) => {
    ctx.server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = ctx.server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await ctx.close();
  await new Promise<void>((resolve) => ctx.server.close(() => resolve()));
});

describe('Krikbuzz Live HTTP & WS contract', () => {
  let fanToken = '';
  let adminToken = '';

  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await request(ctx.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('enforces auth on protected endpoints and supports signup/login', async () => {
    const unauth = await request(ctx.app).get('/api/matches');
    expect(unauth.status).toBe(401);

    const signup = await request(ctx.app).post('/api/auth/signup').send({
      email: 'fan1@example.com',
      password: 'password123',
      name: 'Fan One',
    });
    expect(signup.status).toBe(201);
    expect(signup.body.token).toBeTruthy();
    expect(signup.body.user.role).toBe('fan');
    fanToken = signup.body.token;

    const dup = await request(ctx.app).post('/api/auth/signup').send({
      email: 'fan1@example.com',
      password: 'password123',
      name: 'Fan One',
    });
    expect(dup.status).toBe(409);

    const adminLogin = await request(ctx.app).post('/api/auth/login').send({
      email: 'admin@test.local',
      password: 'admin-password',
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');
    adminToken = adminLogin.body.token;
  });

  it('lists demo match and returns 404 for unknown match', async () => {
    const res = await request(ctx.app)
      .get('/api/matches')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(res.status).toBe(200);
    expect(res.body.matches.some((m: { id: string }) => m.id === 'demo')).toBe(true);

    const unknown = await request(ctx.app)
      .get('/api/matches/does-not-exist/balls?since=0')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(unknown.status).toBe(404);
  });

  it('restricts /simulate to admin (403 for fan, 401 without token)', async () => {
    const noTok = await request(ctx.app).post('/api/matches/demo/simulate').send({});
    expect(noTok.status).toBe(401);

    const fanRes = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ action: 'ball' });
    expect(fanRes.status).toBe(403);

    const adminRes = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'ball', ball: { runs_bat: 4, legal: true } });
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.ball.seq).toBe(1);
  });

  it('locks predictions once over starts, rejects duplicates (409), and scores over completion', async () => {
    // Over 1 already has 1 ball bowled -> should return 409
    const locked = await request(ctx.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(locked.status).toBe(409);

    // Over 2 is not started -> 201
    const pred = await request(ctx.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(pred.status).toBe(201);

    // Duplicate prediction for over 2 -> 409
    const dup = await request(ctx.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(dup.status).toBe(409);

    // Finish over 1 (5 more legal balls) and bowl over 2 (6 legal balls of 1 run each = 6 -> exact match '6-10' = 10 pts)
    for (let i = 0; i < 5; i++) {
      await request(ctx.app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'ball', ball: { runs_bat: 0, extras: 0, extra_type: 'none', wicket: false, legal: true } });
    }
    for (let i = 0; i < 6; i++) {
      await request(ctx.app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'ball', ball: { runs_bat: 1, extras: 0, extra_type: 'none', wicket: false, legal: true } });
    }

    const lb = await request(ctx.app)
      .get('/api/matches/demo/leaderboard')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard[0].total_points).toBe(10);
  });

  it('enforces chat moderation (422) and rate limit (429 with Retry-After)', async () => {
    const blocked = await request(ctx.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'you are a fucking idiot' });
    expect(blocked.status).toBe(422);

    ctx.rateLimiter.reset();
    for (let i = 0; i < 5; i++) {
      const ok = await request(ctx.app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Go team! message ${i}` });
      expect(ok.status).toBe(201);
    }

    const limited = await request(ctx.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: '6th message' });
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeTruthy();
  });

  it('answers grounded match questions and refuses unanswerable ones', async () => {
    const scoreAsk = await request(ctx.app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'What is the current score?' });
    expect(scoreAsk.status).toBe(200);
    expect(scoreAsk.body.answer).toContain('10/0');

    const weatherAsk = await request(ctx.app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'What is the weather forecast?' });
    expect(weatherAsk.status).toBe(200);
    expect(weatherAsk.body.answer).toMatch(/recorded data/i);
  });

  it('replays missed balls on WS reconnect with since=N and streams live balls in order', async () => {
    const ballsRes = await request(ctx.app)
      .get('/api/matches/demo/balls?since=5')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(ballsRes.status).toBe(200);
    const seqs = ballsRes.body.balls.map((b: { seq: number }) => b.seq);
    expect(seqs[0]).toBe(6);
    expect(seqs[seqs.length - 1]).toBe(12);

    const received: number[] = [];
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=8`);

    await new Promise<void>((resolve, reject) => {
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ball') {
          received.push(msg.seq);
          if (received.includes(13)) {
            resolve();
          }
        }
      });
      ws.on('error', reject);
      ws.on('open', async () => {
        // Wait briefly for replay (9..12), then bowl seq 13
        setTimeout(async () => {
          await fetch(`${baseUrl}/api/matches/demo/simulate`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ action: 'ball', ball: { runs_bat: 6, legal: true } }),
          });
        }, 100);
      });
    });

    ws.close();
    expect(received).toEqual([9, 10, 11, 12, 13]);
  });
});
