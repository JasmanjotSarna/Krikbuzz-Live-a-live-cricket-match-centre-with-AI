import type { Ball } from './types';

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
}

export interface BowlerStat {
  name: string;
  overs: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  economy: number;
}

export interface ClientScore {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  batters: BatterStat[];
  bowlers: BowlerStat[];
  currentOverNumber: number;
  currentOverBalls: Ball[];
}

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function computeClientScore(balls: Ball[], innings: number): ClientScore {
  const filtered = balls.filter((b) => b.innings === innings);
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const battersMap = new Map<string, BatterStat>();
  const bowlersMap = new Map<string, BowlerStat>();

  for (const ball of filtered) {
    const total = ball.runs_bat + ball.extras;
    runs += total;
    if (ball.legal) legalBalls += 1;

    if (ball.batter) {
      let bt = battersMap.get(ball.batter);
      if (!bt) {
        bt = { name: ball.batter, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: false };
        battersMap.set(ball.batter, bt);
      }
      if (ball.extra_type !== 'wide') bt.balls += 1;
      bt.runs += ball.runs_bat;
      if (ball.runs_bat === 4) bt.fours += 1;
      if (ball.runs_bat === 6) bt.sixes += 1;
      bt.strikeRate = bt.balls > 0 ? Number(((bt.runs / bt.balls) * 100).toFixed(1)) : 0;
    }

    if (ball.wicket) {
      wickets += 1;
      const outName = ball.player_out || ball.batter;
      const outBt = battersMap.get(outName);
      if (outBt) outBt.out = true;
    }

    if (ball.bowler) {
      let bw = bowlersMap.get(ball.bowler);
      if (!bw) {
        bw = { name: ball.bowler, overs: '0.0', legalBalls: 0, runs: 0, wickets: 0, economy: 0 };
        bowlersMap.set(ball.bowler, bw);
      }
      if (ball.legal) bw.legalBalls += 1;
      const bowlerRuns = ball.extra_type === 'bye' || ball.extra_type === 'leg-bye' ? 0 : total;
      bw.runs += bowlerRuns;
      if (ball.wicket && ball.wicket_kind !== 'run out') bw.wickets += 1;
      bw.overs = formatOvers(bw.legalBalls);
      bw.economy = bw.legalBalls > 0 ? Number((bw.runs / (bw.legalBalls / 6)).toFixed(2)) : 0;
    }
  }

  const last = filtered[filtered.length - 1];
  const currentOverNumber = last ? last.over : 1;
  const currentOverBalls = last ? filtered.filter((b) => b.over === currentOverNumber) : [];

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: legalBalls > 0 ? Number((runs / (legalBalls / 6)).toFixed(2)) : 0,
    batters: Array.from(battersMap.values()),
    bowlers: Array.from(bowlersMap.values()),
    currentOverNumber,
    currentOverBalls,
  };
}
