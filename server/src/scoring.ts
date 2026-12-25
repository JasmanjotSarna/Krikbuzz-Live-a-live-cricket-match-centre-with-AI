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
  totalWickets: number;
  totalFours: number;
  totalSixes: number;
  totalExtras: number;
  highestPartnership: { innings: number; runs: number };
  matchTopScorers: Array<{ name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean }>;
  matchWicketsByBowler: Array<{ name: string; wickets: number; runs: number; overs: string; economy: number }>;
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
    highestPartnershipRuns: number;
  }>;
}

export function computeMatchStats(match: Match, balls: Ball[]): CompactMatchStats {
  const inningsNumbers = Array.from(new Set(balls.map((b) => b.innings))).sort((a, b) => a - b);
  if (inningsNumbers.length === 0) {
    inningsNumbers.push(match.current_innings || 1);
  }

  const aggBatters = new Map<string, { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean }>();
  const aggBowlers = new Map<string, { name: string; wickets: number; runs: number; legalBalls: number }>();

  let totalWickets = 0;
  let totalFours = 0;
  let totalSixes = 0;
  let totalExtras = 0;
  let highestPartnership = { innings: inningsNumbers[0], runs: 0 };

  const inningsStats = inningsNumbers.map((inn) => {
    const innBalls = balls.filter((b) => b.innings === inn);
    const score = computeScore(innBalls, inn);

    totalWickets += score.wickets;
    totalFours += score.fours;
    totalSixes += score.sixes;
    totalExtras += score.extras;

    // Partnerships (current + highest in this innings)
    let pRuns = 0;
    let maxPRuns = 0;
    for (const b of innBalls) {
      pRuns += b.runs_bat + b.extras;
      if (pRuns > maxPRuns) maxPRuns = pRuns;
      if (b.wicket) {
        pRuns = 0;
      }
    }
    const currentPartnershipRuns = pRuns;
    if (maxPRuns >= highestPartnership.runs) {
      highestPartnership = { innings: inn, runs: maxPRuns };
    }

    // Aggregate batters across innings
    for (const b of score.batters) {
      const prev = aggBatters.get(b.name);
      if (!prev) {
        aggBatters.set(b.name, {
          name: b.name,
          runs: b.runs,
          balls: b.balls,
          fours: b.fours,
          sixes: b.sixes,
          out: b.out,
        });
      } else {
        prev.runs += b.runs;
        prev.balls += b.balls;
        prev.fours += b.fours;
        prev.sixes += b.sixes;
        prev.out = b.out;
      }
    }

    // Aggregate bowlers across innings
    for (const bw of score.bowlers) {
      const prev = aggBowlers.get(bw.name);
      if (!prev) {
        aggBowlers.set(bw.name, {
          name: bw.name,
          wickets: bw.wickets,
          runs: bw.runs,
          legalBalls: bw.legalBalls,
        });
      } else {
        prev.wickets += bw.wickets;
        prev.runs += bw.runs;
        prev.legalBalls += bw.legalBalls;
      }
    }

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
      highestPartnershipRuns: maxPRuns,
    };
  });

  const matchTopScorers = Array.from(aggBatters.values())
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
    .slice(0, 8);

  const matchWicketsByBowler = Array.from(aggBowlers.values())
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
    .slice(0, 8)
    .map((bw) => ({
      name: bw.name,
      wickets: bw.wickets,
      runs: bw.runs,
      overs: formatOvers(bw.legalBalls),
      economy: bw.legalBalls > 0 ? Number((bw.runs / (bw.legalBalls / 6)).toFixed(2)) : 0,
    }));

  return {
    matchId: match.id,
    title: match.title,
    teamA: match.team_a,
    teamB: match.team_b,
    status: match.status,
    currentInnings: match.current_innings,
    targetRuns: match.target_runs,
    totalWickets,
    totalFours,
    totalSixes,
    totalExtras,
    highestPartnership,
    matchTopScorers,
    matchWicketsByBowler,
    innings: inningsStats,
  };
}
