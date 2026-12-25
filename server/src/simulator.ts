import type { Database } from './db.js';
import type { PubSubBus } from './pubsub.js';
import type { WsHub } from './wsHub.js';
import type { PushService } from './push.js';
import type { AppConfig } from './config.js';
import type { Ball, ExtraType } from './types.js';
import { computeScore } from './scoring.js';
import {
  getCurrentGenerationBalls,
  getMatch,
  recordBallAndBroadcast,
} from './matchService.js';
import { logger } from './logger.js';

const TEAM_A_BATTERS = [
  'R. Sharma',
  'S. Gill',
  'S. Yadav',
  'T. Varma',
  'H. Pandya',
  'I. Kishan',
  'T. David',
  'N. Wadhera',
  'P. Chawla',
  'J. Bumrah',
  'A. Madhwal',
];

const TEAM_A_BOWLERS = [
  'J. Bumrah',
  'H. Pandya',
  'A. Madhwal',
  'P. Chawla',
  'G. Coetzee',
];

const TEAM_B_BATTERS = [
  'V. Kohli',
  'F. du Plessis',
  'R. Patidar',
  'G. Maxwell',
  'C. Green',
  'D. Karthik',
  'M. Lomror',
  'K. Sharma',
  'M. Siraj',
  'Y. Dayal',
  'L. Ferguson',
];

const TEAM_B_BOWLERS = [
  'M. Siraj',
  'L. Ferguson',
  'Y. Dayal',
  'G. Maxwell',
  'K. Sharma',
];

interface Outcome {
  runs_bat: number;
  extras: number;
  extra_type: ExtraType;
  wicket: boolean;
  wicket_kind: string | null;
  legal: boolean;
  weight: number;
}

const OUTCOMES: Outcome[] = [
  { runs_bat: 0, extras: 0, extra_type: 'none', wicket: false, wicket_kind: null, legal: true, weight: 32 },
  { runs_bat: 1, extras: 0, extra_type: 'none', wicket: false, wicket_kind: null, legal: true, weight: 30 },
  { runs_bat: 2, extras: 0, extra_type: 'none', wicket: false, wicket_kind: null, legal: true, weight: 10 },
  { runs_bat: 3, extras: 0, extra_type: 'none', wicket: false, wicket_kind: null, legal: true, weight: 2 },
  { runs_bat: 4, extras: 0, extra_type: 'none', wicket: false, wicket_kind: null, legal: true, weight: 12 },
  { runs_bat: 6, extras: 0, extra_type: 'none', wicket: false, wicket_kind: null, legal: true, weight: 6 },
  { runs_bat: 0, extras: 1, extra_type: 'wide', wicket: false, wicket_kind: null, legal: false, weight: 3 },
  { runs_bat: 1, extras: 1, extra_type: 'no-ball', wicket: false, wicket_kind: null, legal: false, weight: 1 },
  { runs_bat: 0, extras: 1, extra_type: 'leg-bye', wicket: false, wicket_kind: null, legal: true, weight: 1 },
  { runs_bat: 0, extras: 0, extra_type: 'none', wicket: true, wicket_kind: 'caught', legal: true, weight: 2 },
  { runs_bat: 0, extras: 0, extra_type: 'none', wicket: true, wicket_kind: 'bowled', legal: true, weight: 1 },
];

function pickWeightedOutcome(): Outcome {
  const total = OUTCOMES.reduce((s, o) => s + o.weight, 0);
  let r = Math.random() * total;
  for (const o of OUTCOMES) {
    r -= o.weight;
    if (r <= 0) return o;
  }
  return OUTCOMES[0];
}

function deriveLineupState(balls: Ball[], battingTeam: string[], bowlingTeam: string[]) {
  let striker = battingTeam[0];
  let nonStriker = battingTeam[1];
  let nextBatterIdx = 2;

  for (const b of balls) {
    if (b.wicket) {
      const outName = b.player_out || b.batter;
      const replacement = battingTeam[nextBatterIdx] || `Batter ${nextBatterIdx + 1}`;
      nextBatterIdx += 1;
      if (outName === striker) {
        striker = replacement;
      } else {
        nonStriker = replacement;
      }
    } else {
      const runningRuns = b.runs_bat + (b.extra_type === 'bye' || b.extra_type === 'leg-bye' ? b.extras : 0);
      if (runningRuns % 2 === 1) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }
    // End of over swap
    if (b.legal && b.ball_in_over === 6) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  const legalBalls = balls.filter((b) => b.legal).length;
  const currentOver = Math.floor(legalBalls / 6) + 1;
  const ballInOver = (legalBalls % 6) + 1;
  const bowler = bowlingTeam[(currentOver - 1) % bowlingTeam.length];

  return { striker, nonStriker, bowler, currentOver, ballInOver };
}

export interface SimulatorController {
  start(): void;
  stop(): void;
  setIntervalMs(ms: number): void;
  isRunning(): boolean;
  getIntervalMs(): number;
  bowlOneBall(matchId?: string, scripted?: Partial<Outcome>): Promise<Ball | null>;
}

export function createSimulator(
  db: Database,
  pubsub: PubSubBus,
  wsHub: WsHub,
  pushService: PushService,
  config: AppConfig
): SimulatorController {
  let running = false;
  let intervalMs = config.simulatorIntervalMs;
  let timer: NodeJS.Timeout | null = null;
  let pauseUntil = 0;
  let ticking = false;

  const LOCK_KEY = 'simulator:demo:lock';

  async function bowlOneBall(
    matchId = 'demo',
    scripted?: Partial<Outcome>
  ): Promise<Ball | null> {
    const match = await getMatch(db, matchId);
    if (!match) return null;

    const genBalls = await getCurrentGenerationBalls(db, matchId, match.generation);
    const inn = match.current_innings;
    const innBalls = genBalls.filter((b) => b.innings === inn);
    const score = computeScore(innBalls, inn);

    const targetChased =
      inn === 2 && match.target_runs !== null && score.runs >= match.target_runs;
    const inningsOver =
      score.wickets >= 10 ||
      score.legalBalls >= match.overs_per_innings * 6 ||
      targetChased;

    if (inningsOver && !scripted) {
      if (inn === 1) {
        // Transition to innings 2
        const target = score.runs + 1;
        await db.query(
          'UPDATE matches SET current_innings = 2, target_runs = $1 WHERE id = $2',
          [target, matchId]
        );
        pauseUntil = Date.now() + 3000;
        return null;
      } else {
        // Match completed -> reset to new generation, keeping seq monotonic!
        const nextGen = match.generation + 1;
        await db.query(
          `UPDATE matches
           SET generation = $1, current_innings = 1, target_runs = NULL, status = 'live'
           WHERE id = $2`,
          [nextGen, matchId]
        );
        await wsHub.broadcast(matchId, {
          type: 'match_reset',
          matchId,
          generation: nextGen,
        });
        pauseUntil = Date.now() + 3000;
        return null;
      }
    }

    const battingTeam = inn === 1 ? TEAM_A_BATTERS : TEAM_B_BATTERS;
    const bowlingTeam = inn === 1 ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;
    const state = deriveLineupState(innBalls, battingTeam, bowlingTeam);

    const base = pickWeightedOutcome();
    const outcome: Outcome = { ...base, ...(scripted || {}) };

    const { ball } = await recordBallAndBroadcast(db, wsHub, pushService, config, {
      matchId,
      innings: inn,
      over: state.currentOver,
      ball_in_over: state.ballInOver,
      batter: state.striker,
      non_striker: state.nonStriker,
      bowler: state.bowler,
      runs_bat: outcome.runs_bat,
      extras: outcome.extras,
      extra_type: outcome.extra_type,
      wicket: outcome.wicket,
      wicket_kind: outcome.wicket_kind,
      player_out: outcome.wicket ? state.striker : null,
      legal: outcome.legal,
    });

    return ball;
  }

  async function tick() {
    if (!running || ticking) return;
    if (Date.now() < pauseUntil) return;
    ticking = true;
    try {
      const hasLock = await pubsub.acquireLock(LOCK_KEY, config.instanceId, 10_000);
      if (!hasLock) {
        return;
      }
      await pubsub.renewLock(LOCK_KEY, config.instanceId, 10_000);
      await bowlOneBall('demo');
    } catch (err) {
      logger.error('Simulator tick failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      ticking = false;
    }
  }

  function schedule() {
    if (timer) clearInterval(timer);
    if (!running) return;
    timer = setInterval(() => {
      void tick();
    }, intervalMs);
    timer.unref();
  }

  return {
    start() {
      if (running) return;
      running = true;
      schedule();
      logger.info('Demo match simulator started', { intervalMs });
    },
    stop() {
      running = false;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      logger.info('Demo match simulator stopped');
    },
    setIntervalMs(ms: number) {
      intervalMs = Math.max(250, Math.min(30_000, ms));
      if (running) schedule();
    },
    isRunning() {
      return running;
    },
    getIntervalMs() {
      return intervalMs;
    },
    bowlOneBall,
  };
}
