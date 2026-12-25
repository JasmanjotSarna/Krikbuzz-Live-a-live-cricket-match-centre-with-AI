import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createDatabase, runMigrations } from '../src/db.js';
import { createApp, type AppContext } from '../src/app.js';
import type { AppConfig } from '../src/config.js';

const CLIENT_COUNT = 50;
const MAX_DELIVERY_MS = 1000;

async function main() {
  const targetUrl = process.env.TARGET_URL?.replace(/\/$/, '');
  let ctx: AppContext | null = null;
  let httpBase: string;
  let wsBase: string;
  let adminToken = '';

  if (targetUrl) {
    httpBase = targetUrl;
    wsBase = targetUrl.replace(/^http/, 'ws');
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@krikbuzz.live';
    const adminPassword = process.env.ADMIN_PASSWORD || 'admin1234';
    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    assert.equal(loginRes.status, 200, 'Admin login failed on TARGET_URL');
    const loginJson = (await loginRes.json()) as { token: string };
    adminToken = loginJson.token;
  } else {
    const config: AppConfig = {
      port: 0,
      nodeEnv: 'test',
      databaseUrl: process.env.DATABASE_URL || undefined,
      redisUrl: process.env.REDIS_URL || undefined,
      jwtSecret: 'load-test-secret',
      jwtExpiresIn: '1h',
      geminiApiKey: undefined,
      adminEmail: 'admin@loadtest.local',
      adminPassword: 'admin-password',
      corsOrigin: '*',
      runSimulator: false,
      instanceId: 'load-test',
      vapidPublicKey: undefined,
      vapidPrivateKey: undefined,
      vapidSubject: 'mailto:admin@loadtest.local',
      simulatorIntervalMs: 2500,
    };

    const db = await createDatabase(config.databaseUrl);
    await runMigrations(db);
    ctx = await createApp(db, config);

    await new Promise<void>((resolve) => {
      ctx!.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = ctx.server.address() as { port: number };
    httpBase = `http://127.0.0.1:${addr.port}`;
    wsBase = `ws://127.0.0.1:${addr.port}`;
  }

  let startSince = 0;
  if (targetUrl) {
    const ballsRes = await fetch(`${httpBase}/api/matches/demo/balls?since=0`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const ballsJson = (await ballsRes.json()) as { balls: Array<{ seq: number }> };
    if (ballsJson.balls.length > 0) {
      startSince = ballsJson.balls[ballsJson.balls.length - 1].seq;
    }
  }

  const wsUrl = `${wsBase}/ws?matchId=demo&since=${startSince}`;
  console.log(`Opening ${CLIENT_COUNT} WebSocket clients to ${wsUrl}...`);
  const clients: WebSocket[] = [];
  const receivedByClient = new Map<number, Map<number, number>>();

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, idx) => {
      receivedByClient.set(idx, new Map());
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        ws.on('open', () => resolve());
        ws.on('error', reject);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'ball') {
            receivedByClient.get(idx)!.set(msg.seq, Date.now());
          }
        });
        clients.push(ws);
      });
    })
  );

  async function bowlBall(): Promise<number> {
    if (ctx) {
      const ball = await ctx.simulator.bowlOneBall('demo');
      assert.ok(ball, 'Expected ball to be bowled');
      return ball.seq;
    }
    const res = await fetch(`${httpBase}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: 'ball' }),
    });
    assert.equal(res.status, 200, 'Expected 200 from /simulate');
    const json = (await res.json()) as { ball: { seq: number } | null };
    assert.ok(json.ball, 'Expected ball to be bowled');
    return json.ball.seq;
  }

  console.log('All 50 clients connected. Bowling 5 balls and measuring fan-out latency...');
  const sentTimes = new Map<number, number>();
  for (let i = 0; i < 5; i++) {
    const tSent = Date.now();
    const seq = await bowlBall();
    sentTimes.set(seq, tSent);
    await new Promise((r) => setTimeout(r, 150));
  }

  await new Promise((r) => setTimeout(r, 600));

  let maxLatency = 0;
  for (let idx = 0; idx < CLIENT_COUNT; idx++) {
    const map = receivedByClient.get(idx)!;
    for (const [seq, tSent] of sentTimes.entries()) {
      const tRecv = map.get(seq);
      assert.ok(tRecv !== undefined, `Client ${idx} missed seq ${seq}`);
      const latency = tRecv - tSent;
      if (latency > maxLatency) maxLatency = latency;
      assert.ok(
        latency <= MAX_DELIVERY_MS,
        `Client ${idx} received seq ${seq} in ${latency}ms (> ${MAX_DELIVERY_MS}ms)`
      );
    }
  }
  console.log(`PASS: All 50 clients received all 5 balls. Max latency = ${maxLatency}ms`);

  const replaySince = Math.max(...sentTimes.keys());
  clients[0].close();
  await new Promise((r) => setTimeout(r, 100));
  const expectedReplay: number[] = [];
  for (let i = 0; i < 3; i++) {
    expectedReplay.push(await bowlBall());
  }

  const replayedSeqs: number[] = [];
  await new Promise<void>((resolve, reject) => {
    const wsReconnect = new WebSocket(`${wsBase}/ws?matchId=demo&since=${replaySince}`);
    wsReconnect.on('error', reject);
    wsReconnect.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball' && msg.seq > replaySince) {
        replayedSeqs.push(msg.seq);
        if (replayedSeqs.length === 3) {
          wsReconnect.close();
          resolve();
        }
      }
    });
  });

  assert.deepEqual(replayedSeqs, expectedReplay, 'Reconnect replay must have no gaps or reordering');
  console.log(`PASS: Reconnect replay received [${expectedReplay.join(', ')}] with no gaps or reordering.`);

  for (const ws of clients) {
    if (ws.readyState === WebSocket.OPEN) ws.close();
  }
  if (ctx) {
    await ctx.close();
    await new Promise<void>((resolve) => ctx!.server.close(() => resolve()));
  }
}

main().catch((err) => {
  console.error('LOAD TEST FAILED:', err);
  process.exit(1);
});
