import type { Ball } from '../types';

export interface BatterRow {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal?: string;
}

export interface BowlerRow {
  name: string;
  overs: string;
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  overs: string;
  batter: string;
  kind: string;
}

export interface Partnership {
  runs: number;
  balls: number;
  batter1: string;
  batter1Runs: number;
  batter2: string;
  batter2Runs: number;
  active: boolean;
}

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  fours: number;
  sixes: number;
  cumulativeRuns: number;
  balls: Ball[];
}

export interface InningsComputed {
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  batters: BatterRow[];
  bowlers: BowlerRow[];
  fallOfWickets: FallOfWicket[];
  partnerships: Partnership[];
  currentPartnership: Partnership | null;
  overSummaries: OverSummary[];
  currentOverNumber: number;
  currentOverBalls: Ball[];
  lastSixBalls: Ball[];
  distribution: {
    dots: number;
    ones: number;
    twos: number;
    threes: number;
    fours: number;
    sixes: number;
    extras: number;
  };
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
}

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function computeInningsDetail(balls: Ball[], innings: number): InningsComputed {
  const filtered = balls.filter((b) => b.innings === innings);
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;

  const distribution = {
    dots: 0,
    ones: 0,
    twos: 0,
    threes: 0,
    fours: 0,
    sixes: 0,
    extras: 0,
  };

  const battersMap = new Map<string, BatterRow>();
  const bowlersMap = new Map<string, BowlerRow>();
  const overMap = new Map<number, { runs: number; wickets: number; fours: number; sixes: number; balls: Ball[]; legalCount: number; bowlerRuns: number; bowler: string }>();
  const fallOfWickets: FallOfWicket[] = [];
  const partnerships: Partnership[] = [];

  let activeP: {
    runs: number;
    balls: number;
    contrib: Map<string, number>;
  } = { runs: 0, balls: 0, contrib: new Map() };

  for (const ball of filtered) {
    const total = ball.runs_bat + ball.extras;
    runs += total;
    if (ball.legal) legalBalls += 1;

    if (ball.extra_type === 'wide') wides += ball.extras;
    else if (ball.extra_type === 'no-ball') noBalls += ball.extras;
    else if (ball.extra_type === 'bye') byes += ball.extras;
    else if (ball.extra_type === 'leg-bye') legByes += ball.extras;

    if (ball.extras > 0) distribution.extras += 1;
    if (ball.extra_type !== 'bye' && ball.extra_type !== 'leg-bye') {
      if (ball.runs_bat === 0 && ball.extras === 0 && !ball.wicket) distribution.dots += 1;
      else if (ball.runs_bat === 1) distribution.ones += 1;
      else if (ball.runs_bat === 2) distribution.twos += 1;
      else if (ball.runs_bat === 3) distribution.threes += 1;
      else if (ball.runs_bat === 4) distribution.fours += 1;
      else if (ball.runs_bat === 6) distribution.sixes += 1;
    }

    // Batter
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
    if (ball.non_striker && !battersMap.has(ball.non_striker)) {
      battersMap.set(ball.non_striker, {
        name: ball.non_striker,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
      });
    }

    // Partnership tracking
    activeP.runs += total;
    if (ball.extra_type !== 'wide') activeP.balls += 1;
    if (ball.batter) {
      activeP.contrib.set(ball.batter, (activeP.contrib.get(ball.batter) || 0) + ball.runs_bat);
    }
    if (ball.non_striker && !activeP.contrib.has(ball.non_striker)) {
      activeP.contrib.set(ball.non_striker, 0);
    }

    // Bowler
    const bowlerRuns = ball.extra_type === 'bye' || ball.extra_type === 'leg-bye' ? 0 : total;
    if (ball.bowler) {
      let bw = bowlersMap.get(ball.bowler);
      if (!bw) {
        bw = { name: ball.bowler, overs: '0.0', legalBalls: 0, maidens: 0, runs: 0, wickets: 0, economy: 0 };
        bowlersMap.set(ball.bowler, bw);
      }
      if (ball.legal) bw.legalBalls += 1;
      bw.runs += bowlerRuns;
      if (ball.wicket && ball.wicket_kind !== 'run out') bw.wickets += 1;
      bw.overs = formatOvers(bw.legalBalls);
      bw.economy = bw.legalBalls > 0 ? Number((bw.runs / (bw.legalBalls / 6)).toFixed(2)) : 0;
    }

    // Over summary
    let ov = overMap.get(ball.over);
    if (!ov) {
      ov = { runs: 0, wickets: 0, fours: 0, sixes: 0, balls: [], legalCount: 0, bowlerRuns: 0, bowler: ball.bowler };
      overMap.set(ball.over, ov);
    }
    ov.runs += total;
    ov.bowlerRuns += bowlerRuns;
    if (ball.legal) ov.legalCount += 1;
    if (ball.wicket) ov.wickets += 1;
    if (ball.runs_bat === 4) ov.fours += 1;
    if (ball.runs_bat === 6) ov.sixes += 1;
    ov.balls.push(ball);

    if (ball.wicket) {
      wickets += 1;
      const outName = ball.player_out || ball.batter;
      const outBt = battersMap.get(outName);
      if (outBt) {
        outBt.out = true;
        outBt.dismissal = ball.wicket_kind || 'out';
      }
      fallOfWickets.push({
        wicketNumber: wickets,
        score: runs,
        overs: formatOvers(legalBalls),
        batter: outName,
        kind: ball.wicket_kind || 'out',
      });

      const entries = Array.from(activeP.contrib.entries());
      partnerships.push({
        runs: activeP.runs,
        balls: activeP.balls,
        batter1: entries[0]?.[0] || ball.batter,
        batter1Runs: entries[0]?.[1] || 0,
        batter2: entries[1]?.[0] || ball.non_striker || 'Partner',
        batter2Runs: entries[1]?.[1] || 0,
        active: false,
      });
      activeP = { runs: 0, balls: 0, contrib: new Map() };
    }
  }

  // Maidens calculation
  for (const ov of overMap.values()) {
    if (ov.legalCount >= 6 && ov.bowlerRuns === 0 && ov.bowler) {
      const bw = bowlersMap.get(ov.bowler);
      if (bw) bw.maidens += 1;
    }
  }

  // Current active partnership
  let currentPartnership: Partnership | null = null;
  if (filtered.length > 0) {
    const entries = Array.from(activeP.contrib.entries());
    const last = filtered[filtered.length - 1];
    currentPartnership = {
      runs: activeP.runs,
      balls: activeP.balls,
      batter1: entries[0]?.[0] || last.batter,
      batter1Runs: entries[0]?.[1] || 0,
      batter2: entries[1]?.[0] || last.non_striker || 'Partner',
      batter2Runs: entries[1]?.[1] || 0,
      active: true,
    };
  }

  const overSummaries: OverSummary[] = [];
  let cum = 0;
  for (const overNum of Array.from(overMap.keys()).sort((a, b) => a - b)) {
    const ov = overMap.get(overNum)!;
    cum += ov.runs;
    overSummaries.push({
      over: overNum,
      runs: ov.runs,
      wickets: ov.wickets,
      fours: ov.fours,
      sixes: ov.sixes,
      cumulativeRuns: cum,
      balls: ov.balls,
    });
  }

  const last = filtered[filtered.length - 1];
  const currentOverNumber = last ? last.over : 1;
  const currentOverBalls = last ? filtered.filter((b) => b.over === currentOverNumber) : [];

  return {
    innings: innings,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: legalBalls > 0 ? Number((runs / (legalBalls / 6)).toFixed(2)) : 0,
    extras: {
      total: wides + noBalls + byes + legByes,
      wides,
      noBalls,
      byes,
      legByes,
    },
    batters: Array.from(battersMap.values()),
    bowlers: Array.from(bowlersMap.values()),
    fallOfWickets,
    partnerships,
    currentPartnership,
    overSummaries,
    currentOverNumber,
    currentOverBalls,
    lastSixBalls: filtered.slice(-6),
    distribution,
    striker: last?.batter || null,
    nonStriker: last?.non_striker || null,
    currentBowler: last?.bowler || null,
  };
}

export function getTeamInitials(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return name.slice(0, 3).toUpperCase();
}
