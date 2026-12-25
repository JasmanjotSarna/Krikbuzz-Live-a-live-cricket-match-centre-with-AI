import { Ball, BatterLine, BowlerLine, Bucket, InningsScore, Match } from './types.js';

export function formatOvers(legalBalls: number): string {
  const overs = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${overs}.${balls}`;
}

export function computeScore(balls: Ball[], inningsFilter?: number): InningsScore {
  const filtered =
    inningsFilter !== undefined ? balls.filter((b) => b.innings === inningsFilter) : balls;

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let fours = 0;
  let sixes = 0;

  const battersMap = new Map<string, BatterLine>();
  const bowlersMap = new Map<string, BowlerLine>();
  const overRuns: Record<number, number> = {};

  const getOrCreateBatter = (name: string): BatterLine => {
    let b = battersMap.get(name);
    if (!b) {
      b = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: false };
      battersMap.set(name, b);
    }
    return b;
  };

  const getOrCreateBowler = (name: string): BowlerLine => {
    let bw = bowlersMap.get(name);
    if (!bw) {
      bw = { name, overs: '0.0', legalBalls: 0, runs: 0, wickets: 0, economy: 0 };
      bowlersMap.set(name, bw);
    }
    return bw;
  };

  for (const ball of filtered) {
    const totalBallRuns = ball.runs_bat + ball.extras;
    runs += totalBallRuns;
    extras += ball.extras;

    if (ball.legal) {
      legalBalls += 1;
    }

    if (ball.runs_bat === 4 && ball.extra_type !== 'bye' && ball.extra_type !== 'leg-bye') {
      fours += 1;
    } else if (ball.runs_bat === 6 && ball.extra_type !== 'bye' && ball.extra_type !== 'leg-bye') {
      sixes += 1;
    }

    overRuns[ball.over] = (overRuns[ball.over] || 0) + totalBallRuns;

    // Batter stats
    if (ball.batter) {
      const batter = getOrCreateBatter(ball.batter);
      // Wides do not count as a ball faced by the batter; no-balls do
      if (ball.extra_type !== 'wide') {
        batter.balls += 1;
      }
      batter.runs += ball.runs_bat;
      if (ball.runs_bat === 4) batter.fours += 1;
      if (ball.runs_bat === 6) batter.sixes += 1;
      batter.strikeRate =
        batter.balls > 0 ? Number(((batter.runs / batter.balls) * 100).toFixed(2)) : 0;
    }

    if (ball.wicket) {
      wickets += 1;
      const outName = ball.player_out || ball.batter;
      if (outName) {
        const outBatter = getOrCreateBatter(outName);
        outBatter.out = true;
        outBatter.dismissal = ball.wicket_kind || 'out';
      }
    }

    // Bowler stats
    if (ball.bowler) {
      const bowler = getOrCreateBowler(ball.bowler);
      if (ball.legal) {
        bowler.legalBalls += 1;
      }
      // Byes and leg-byes are not charged to the bowler's runs conceded
      const bowlerRuns =
        ball.extra_type === 'bye' || ball.extra_type === 'leg-bye' ? 0 : totalBallRuns;
      bowler.runs += bowlerRuns;
      if (ball.wicket && ball.wicket_kind !== 'run out') {
        bowler.wickets += 1;
      }
      bowler.overs = formatOvers(bowler.legalBalls);
      bowler.economy =
        bowler.legalBalls > 0
          ? Number((bowler.runs / (bowler.legalBalls / 6)).toFixed(2))
          : 0;
    }
  }

  const runRate = legalBalls > 0 ? Number((runs / (legalBalls / 6)).toFixed(2)) : 0;
  const overs = formatOvers(legalBalls);

  // Determine current over number: if legalBalls % 6 === 0 and > 0, check if last ball was in completed over
  const lastBall = filtered[filtered.length - 1];
  const currentOverNumber = lastBall ? lastBall.over : 1;
  const currentOverBalls = lastBall
    ? filtered.filter((b) => b.over === currentOverNumber)
    : [];

  return {
    innings: inningsFilter ?? (lastBall?.innings || 1),
    runs,
    wickets,
    legalBalls,
    overs,
    runRate,
    extras,
    fours,
    sixes,
    batters: Array.from(battersMap.values()),
    bowlers: Array.from(bowlersMap.values()),
    currentOverBalls,
    currentOverNumber,
    overRuns,
  };
}

export function bucketForRuns(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_INDEX: Record<Bucket, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function scorePredictionBucket(predicted: Bucket, actualRuns: number): number {
  const actualBucket = bucketForRuns(actualRuns);
  const diff = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export interface CompactMatchStats {
  matchId: string;
  title: string;
  teamA: string;
  teamB: string;
  status: string;
  currentInnings: number;
  targetRuns: number | null;
  innings: Array<{
    innings: number;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    extras: number;
    fours: number;
    sixes: number;
    topScorers: Array<{ name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean }>;
    wicketsByBowler: Array<{ name: string; wickets: number; runs: number; overs: string; economy: number }>;
    overByOverRuns: Record<number, number>;
    currentPartnershipRuns: number;
  }>;
}

export function computeMatchStats(match: Match, balls: Ball[]): CompactMatchStats {
  const inningsNumbers = Array.from(new Set(balls.map((b) => b.innings))).sort((a, b) => a - b);
  if (inningsNumbers.length === 0) {
    inningsNumbers.push(match.current_innings || 1);
  }

  const inningsStats = inningsNumbers.map((inn) => {
    const innBalls = balls.filter((b) => b.innings === inn);
    const score = computeScore(innBalls, inn);

    // Current partnership: runs since last wicket
    let lastWicketIdx = -1;
    for (let i = innBalls.length - 1; i >= 0; i--) {
      if (innBalls[i].wicket) {
        lastWicketIdx = i;
        break;
      }
    }
    const partnershipBalls = innBalls.slice(lastWicketIdx + 1);
    const currentPartnershipRuns = partnershipBalls.reduce(
      (sum, b) => sum + b.runs_bat + b.extras,
      0
    );

    const topScorers = [...score.batters]
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
      .slice(0, 5)
      .map(({ name, runs, balls: bCount, fours, sixes, out }) => ({
        name,
        runs,
        balls: bCount,
        fours,
        sixes,
        out,
      }));

    const wicketsByBowler = [...score.bowlers]
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
      .slice(0, 5)
      .map(({ name, wickets, runs, overs, economy }) => ({
        name,
        wickets,
        runs,
        overs,
        economy,
      }));

    return {
      innings: inn,
      runs: score.runs,
      wickets: score.wickets,
      overs: score.overs,
      runRate: score.runRate,
      extras: score.extras,
      fours: score.fours,
      sixes: score.sixes,
      topScorers,
      wicketsByBowler,
      overByOverRuns: score.overRuns,
      currentPartnershipRuns,
    };
  });

  return {
    matchId: match.id,
    title: match.title,
    teamA: match.team_a,
    teamB: match.team_b,
    status: match.status,
    currentInnings: match.current_innings,
    targetRuns: match.target_runs,
    innings: inningsStats,
  };
}
