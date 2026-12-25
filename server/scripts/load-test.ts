import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createDatabase, runMigrations } from '../src/db.js';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';

const CLIENT_COUNT = 50;
const MAX_DELIVERY_MS = 1000;

async function main() {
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
  const ctx = await createApp(db, config);

  await new Promise<void>((resolve) => {
    ctx.server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = ctx.server.address() as { port: number };
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws?matchId=demo&since=0`;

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

  console.log('All 50 clients connected. Bowling 5 balls and measuring fan-out latency...');
  const sentTimes = new Map<number, number>();
  for (let i = 0; i < 5; i++) {
    const tSent = Date.now();
    const ball = await ctx.simulator.bowlOneBall('demo');
    assert.ok(ball, 'Expected ball to be bowled');
    sentTimes.set(ball.seq, tSent);
    await new Promise((r) => setTimeout(r, 150));
  }

  // Allow up to 500ms for any trailing delivery
  await new Promise((r) => setTimeout(r, 500));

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

  // Reconnect replay test: drop client 0, bowl 3 balls, reconnect with since=5
  clients[0].close();
  await new Promise((r) => setTimeout(r, 100));
  for (let i = 0; i < 3; i++) {
    await ctx.simulator.bowlOneBall('demo');
  }

  const replayedSeqs: number[] = [];
  await new Promise<void>((resolve, reject) => {
    const wsReconnect = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?matchId=demo&since=5`);
    wsReconnect.on('error', reject);
    wsReconnect.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        replayedSeqs.push(msg.seq);
        if (replayedSeqs.length === 3) {
          wsReconnect.close();
          resolve();
        }
      }
    });
  });

  assert.deepEqual(replayedSeqs, [6, 7, 8], 'Reconnect replay must have no gaps or reordering');
  console.log('PASS: Reconnect replay received [6, 7, 8] with no gaps or reordering.');

  for (const ws of clients) {
    if (ws.readyState === WebSocket.OPEN) ws.close();
  }
  await ctx.close();
  await new Promise<void>((resolve) => ctx.server.close(() => resolve()));
}

main().catch((err) => {
  console.error('LOAD TEST FAILED:', err);
  process.exit(1);
});
