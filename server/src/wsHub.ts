import type { Server as HttpServer } from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type { Database } from './db.js';
import type { PubSubBus } from './pubsub.js';
import type { Ball, WsMessage } from './types.js';
import { logger } from './logger.js';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  replaying: boolean;
  liveBuffer: WsMessage[];
  lastSentSeq: number;
}

export interface WsHub {
  broadcast(matchId: string, message: WsMessage): Promise<void>;
  getClientCount(matchId?: string): number;
  hasWatchers(matchId: string): Promise<boolean>;
  close(): Promise<void>;
}

export function mapBallRow(row: Record<string, unknown>): Ball {
  return {
    id: String(row.id),
    match_id: String(row.match_id),
    generation: Number(row.generation),
    seq: Number(row.seq),
    innings: Number(row.innings),
    over: Number(row.over_num),
    ball_in_over: Number(row.ball_in_over),
    batter: String(row.batter),
    non_striker: String(row.non_striker || ''),
    bowler: String(row.bowler),
    runs_bat: Number(row.runs_bat),
    extras: Number(row.extras),
    extra_type: row.extra_type as Ball['extra_type'],
    wicket: Boolean(row.wicket),
    wicket_kind: row.wicket_kind ? String(row.wicket_kind) : null,
    player_out: row.player_out ? String(row.player_out) : null,
    legal: Boolean(row.legal),
    commentary: row.commentary ? String(row.commentary) : null,
    created_at:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
  };
}

export function createWsHub(
  httpServer: HttpServer,
  db: Database,
  pubsub: PubSubBus,
  instanceId = 'default'
): WsHub {
  const wss = new WebSocketServer({ noServer: true });
  const matchClients = new Map<string, Set<ClientState>>();
  const matchUnsubs = new Map<string, () => void>();
  const PRESENCE_TTL_MS = 15_000;

  function syncPresence(matchId: string) {
    const count = matchClients.get(matchId)?.size || 0;
    void pubsub.setPresence(matchId, instanceId, count, PRESENCE_TTL_MS).catch(() => {});
  }

  function deliverToClient(client: ClientState, message: WsMessage) {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    if (message.type === 'ball') {
      if (message.seq <= client.lastSentSeq) return;
      client.lastSentSeq = message.seq;
    }
    client.ws.send(JSON.stringify(message));
  }

  function ensureSubscribed(matchId: string) {
    if (matchUnsubs.has(matchId)) return;
    const unsub = pubsub.subscribe(matchId, (message) => {
      const clients = matchClients.get(matchId);
      if (!clients) return;
      for (const client of clients) {
        if (client.replaying) {
          client.liveBuffer.push(message);
        } else {
          deliverToClient(client, message);
        }
      }
    });
    matchUnsubs.set(matchId, unsub);
  }

  function removeClient(client: ClientState) {
    const set = matchClients.get(client.matchId);
    if (!set) return;
    set.delete(client);
    syncPresence(client.matchId);
    if (set.size === 0) {
      matchClients.delete(client.matchId);
      const unsub = matchUnsubs.get(client.matchId);
      if (unsub) {
        unsub();
        matchUnsubs.delete(client.matchId);
      }
    }
  }

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws, req) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const since = sinceParam !== null && !Number.isNaN(Number(sinceParam)) ? Number(sinceParam) : 0;

    // Verify match exists
    const matchCheck = await db.query<{ id: string }>(
      'SELECT id FROM matches WHERE id = $1',
      [matchId]
    );
    if (matchCheck.rows.length === 0) {
      ws.close(1008, 'Unknown match');
      return;
    }

    const client: ClientState = {
      ws,
      matchId,
      isAlive: true,
      replaying: true,
      liveBuffer: [],
      lastSentSeq: since,
    };

    let set = matchClients.get(matchId);
    if (!set) {
      set = new Set();
      matchClients.set(matchId, set);
    }
    set.add(client);
    ensureSubscribed(matchId);
    syncPresence(matchId);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      removeClient(client);
    });

    ws.on('error', () => {
      removeClient(client);
    });

    // Replay missed balls from Postgres while buffering live messages
    try {
      const res = await db.query<Record<string, unknown>>(
        'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
        [matchId, since]
      );
      for (const row of res.rows) {
        if (ws.readyState !== WebSocket.OPEN) break;
        const ball = mapBallRow(row);
        deliverToClient(client, { type: 'ball', ...ball });
      }
      // Flush buffered live messages with seq > lastSentSeq
      client.replaying = false;
      for (const msg of client.liveBuffer) {
        deliverToClient(client, msg);
      }
      client.liveBuffer = [];
    } catch (err) {
      logger.error('WS replay failed', {
        matchId,
        since,
        error: err instanceof Error ? err.message : String(err),
      });
      client.replaying = false;
      client.liveBuffer = [];
    }
  });

  // Heartbeat every 30s
  const heartbeat = setInterval(() => {
    for (const set of matchClients.values()) {
      for (const client of set) {
        if (!client.isAlive) {
          client.ws.terminate();
          removeClient(client);
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 30_000);
  heartbeat.unref();

  const presenceRefresh = setInterval(() => {
    for (const matchId of matchClients.keys()) {
      syncPresence(matchId);
    }
  }, 5_000);
  presenceRefresh.unref();

  return {
    async broadcast(matchId: string, message: WsMessage) {
      await pubsub.publish(matchId, message);
    },
    getClientCount(matchId?: string) {
      if (matchId) {
        return matchClients.get(matchId)?.size || 0;
      }
      let total = 0;
      for (const set of matchClients.values()) {
        total += set.size;
      }
      return total;
    },
    async hasWatchers(matchId: string) {
      if ((matchClients.get(matchId)?.size || 0) > 0) {
        return true;
      }
      try {
        return (await pubsub.getTotalClients(matchId)) > 0;
      } catch {
        return false;
      }
    },
    async close() {
      clearInterval(heartbeat);
      clearInterval(presenceRefresh);
      for (const unsub of matchUnsubs.values()) {
        unsub();
      }
      matchUnsubs.clear();
      for (const set of matchClients.values()) {
        for (const c of set) {
          c.ws.close();
        }
      }
      matchClients.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
