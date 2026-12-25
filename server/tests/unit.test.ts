import { describe, expect, it } from 'vitest';
import {
  bucketForRuns,
  computeMatchStats,
  computeScore,
  scorePredictionBucket,
} from '../src/scoring.js';
import { SlidingWindowRateLimiter } from '../src/rateLimit.js';
import {
  deterministicAskAnswer,
  generateBallCommentary,
  isGeminiCircuitOpen,
  resetGeminiCircuitBreaker,
  verifyNumbersGrounded,
} from '../src/llm.js';
import { isLocallyBlocked, sanitizeChatText } from '../src/moderation.js';
import type { Ball, Match } from '../src/types.js';

function makeBall(overrides: Partial<Ball>): Ball {
  return {
    id: 'b1',
    match_id: 'demo',
    generation: 1,
    seq: 1,
    innings: 1,
    over: 1,
    ball_in_over: 1,
    batter: 'R. Sharma',
    non_striker: 'S. Gill',
    bowler: 'M. Siraj',
    runs_bat: 0,
    extras: 0,
    extra_type: 'none',
    wicket: false,
    wicket_kind: null,
    player_out: null,
    legal: true,
    commentary: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('computeScore', () => {
  it('counts legal balls only for overs and handles wides/no-balls/byes', () => {
    const balls: Ball[] = [
      makeBall({ seq: 1, runs_bat: 4 }),
      makeBall({ seq: 2, runs_bat: 0, extras: 1, extra_type: 'wide', legal: false }),
      makeBall({ seq: 3, runs_bat: 6, extras: 1, extra_type: 'no-ball', legal: false }),
      makeBall({ seq: 4, runs_bat: 0, extras: 1, extra_type: 'leg-bye', legal: true }),
      makeBall({ seq: 5, runs_bat: 1, wicket: false, legal: true }),
      makeBall({ seq: 6, runs_bat: 0, wicket: true, wicket_kind: 'bowled', player_out: 'S. Gill', legal: true }),
    ];

    const score = computeScore(balls, 1);
    // Total runs: 4 + 1(wd) + 6+1(nb) + 1(lb) + 1 + 0 = 14
    expect(score.runs).toBe(14);
    expect(score.wickets).toBe(1);
    expect(score.legalBalls).toBe(4);
    expect(score.overs).toBe('0.4');
    // Run rate: 14 / (4/6) = 21.0
    expect(score.runRate).toBe(21);
    expect(score.extras).toBe(3);
    expect(score.fours).toBe(1);
    expect(score.sixes).toBe(1);

    const bowler = score.bowlers[0];
    // Bowler charged 14 - 1 (leg-bye) = 13 runs, 0.4 overs, 1 wicket
    expect(bowler.runs).toBe(13);
    expect(bowler.overs).toBe('0.4');
    expect(bowler.wickets).toBe(1);
  });

  it('formats complete overs as O.0', () => {
    const balls: Ball[] = Array.from({ length: 6 }, (_, i) =>
      makeBall({ seq: i + 1, ball_in_over: i + 1, runs_bat: 1 })
    );
    const score = computeScore(balls, 1);
    expect(score.overs).toBe('1.0');
    expect(score.runs).toBe(6);
    expect(score.runRate).toBe(6);
  });
});

describe('bucket scoring', () => {
  it('maps runs to buckets accurately', () => {
    expect(bucketForRuns(0)).toBe('0-5');
    expect(bucketForRuns(5)).toBe('0-5');
    expect(bucketForRuns(6)).toBe('6-10');
    expect(bucketForRuns(10)).toBe('6-10');
    expect(bucketForRuns(11)).toBe('11+');
  });

  it('awards 10 for exact, 3 for adjacent, 0 otherwise', () => {
    expect(scorePredictionBucket('0-5', 3)).toBe(10);
    expect(scorePredictionBucket('0-5', 8)).toBe(3);
    expect(scorePredictionBucket('0-5', 15)).toBe(0);

    expect(scorePredictionBucket('6-10', 7)).toBe(10);
    expect(scorePredictionBucket('6-10', 2)).toBe(3);
    expect(scorePredictionBucket('6-10', 12)).toBe(3);

    expect(scorePredictionBucket('11+', 14)).toBe(10);
    expect(scorePredictionBucket('11+', 8)).toBe(3);
    expect(scorePredictionBucket('11+', 4)).toBe(0);
  });
});

describe('SlidingWindowRateLimiter', () => {
  it('allows 5 requests in 10s and blocks the 6th with Retry-After', () => {
    const limiter = new SlidingWindowRateLimiter(5, 10_000);
    const t0 = 100_000;
    for (let i = 0; i < 5; i++) {
      expect(limiter.check('user-1', t0 + i * 100).allowed).toBe(true);
    }
    const blocked = limiter.check('user-1', t0 + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // After window passes, allowed again
    expect(limiter.check('user-1', t0 + 10_001).allowed).toBe(true);
  });
});

describe('moderation & grounding', () => {
  it('blocks obvious abuse locally and sanitizes text', () => {
    expect(isLocallyBlocked('great six!')).toBe(false);
    expect(isLocallyBlocked('you are a fucking idiot')).toBe(true);
    expect(sanitizeChatText('  hello   world \u0000 ')).toBe('hello world');
  });

  it('rejects ungrounded numbers in AI answers', () => {
    const match: Match = {
      id: 'demo',
      title: 'A vs B',
      team_a: 'A',
      team_b: 'B',
      overs_per_innings: 20,
      status: 'live',
      current_innings: 1,
      generation: 1,
      next_seq: 2,
      target_runs: null,
      created_at: new Date().toISOString(),
    };
    const stats = computeMatchStats(match, [makeBall({ seq: 1, runs_bat: 4 })]);
    expect(verifyNumbersGrounded('Score is 4/0 in 0.1 overs.', stats)).toBe(true);
    expect(verifyNumbersGrounded('Score is 199/2 in 15.0 overs.', stats)).toBe(false);
  });
});

describe('commentary watcher gating & circuit breaker', () => {
  it('skips Gemini and returns template mode when no watchers are connected', async () => {
    resetGeminiCircuitBreaker();
    const ball = makeBall({ seq: 1, runs_bat: 6 });
    const res = await generateBallCommentary(
      'fake-key',
      ball,
      { runs: 6, wickets: 0, overs: '0.1', innings: 1 },
      false
    );
    expect(res.mode).toBe('template');
    expect(res.text).toContain('SIX!');
  });

  it('opens circuit breaker for 60s after a 429 response', async () => {
    resetGeminiCircuitBreaker();
    const origFetch = globalThis.fetch;
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return new Response('rate limited', { status: 429 });
    }) as typeof fetch;

    try {
      const ball = makeBall({ seq: 1, runs_bat: 4 });
      const r1 = await generateBallCommentary(
        'fake-key',
        ball,
        { runs: 4, wickets: 0, overs: '0.1', innings: 1 },
        true
      );
      expect(r1.mode).toBe('template');
      expect(isGeminiCircuitOpen()).toBe(true);
      expect(fetchCount).toBe(1);

      // Next call should not hit fetch at all while circuit is open
      const r2 = await generateBallCommentary(
        'fake-key',
        ball,
        { runs: 4, wickets: 0, overs: '0.1', innings: 1 },
        true
      );
      expect(r2.mode).toBe('template');
      expect(fetchCount).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
      resetGeminiCircuitBreaker();
    }
  });
});

describe('match-wide deterministic Ask handlers', () => {
  const baseMatch: Match = {
    id: 'demo',
    title: 'A vs B',
    team_a: 'A',
    team_b: 'B',
    overs_per_innings: 20,
    status: 'live',
    current_innings: 2,
    generation: 1,
    next_seq: 10,
    target_runs: 62,
    created_at: new Date().toISOString(),
  };

  it('answers top scorer across both innings and supports explicit innings override', () => {
    const balls: Ball[] = [
      makeBall({ seq: 1, innings: 1, batter: 'H. Pandya', bowler: 'M. Siraj', runs_bat: 6 }),
      makeBall({ seq: 2, innings: 1, batter: 'H. Pandya', bowler: 'M. Siraj', runs_bat: 6 }),
      makeBall({ seq: 3, innings: 1, batter: 'R. Sharma', bowler: 'M. Siraj', runs_bat: 4, wicket: true, player_out: 'R. Sharma' }),
      makeBall({ seq: 4, innings: 2, batter: 'F. du Plessis', bowler: 'J. Bumrah', runs_bat: 4 }),
      makeBall({ seq: 5, innings: 2, batter: 'F. du Plessis', bowler: 'J. Bumrah', runs_bat: 4 }),
    ];
    const stats = computeMatchStats(baseMatch, balls);

    const matchWide = deterministicAskAnswer('Who is the top scorer?', stats);
    expect(matchWide.answer).toContain('H. Pandya is the top scorer in the match with 12 runs');
    expect(matchWide.answer).toContain('Innings 1: H. Pandya 12*');
    expect(matchWide.answer).toContain('Innings 2: F. du Plessis 8*');
    expect(verifyNumbersGrounded(matchWide.answer, stats)).toBe(true);

    const inn2 = deterministicAskAnswer('Who is the top scorer in the second innings?', stats);
    expect(inn2.answer).toContain('F. du Plessis is the top scorer in innings 2 with 8 runs');
    expect(verifyNumbersGrounded(inn2.answer, stats)).toBe(true);

    const chasing = deterministicAskAnswer('Who is the leading scorer for the chasing side?', stats);
    expect(chasing.answer).toContain('F. du Plessis');
  });

  it('handles ties and sums runs when a batter appears in both innings', () => {
    const balls: Ball[] = [
      makeBall({ seq: 1, innings: 1, batter: 'S. Yadav', bowler: 'M. Siraj', runs_bat: 6 }),
      makeBall({ seq: 2, innings: 1, batter: 'R. Sharma', bowler: 'M. Siraj', runs_bat: 6 }),
      makeBall({ seq: 3, innings: 1, batter: 'R. Sharma', bowler: 'M. Siraj', runs_bat: 4 }),
      // S. Yadav also bats in innings 2 (4 runs -> total 10, tied with R. Sharma's 10)
      makeBall({ seq: 4, innings: 2, batter: 'S. Yadav', bowler: 'J. Bumrah', runs_bat: 4 }),
    ];
    const stats = computeMatchStats(baseMatch, balls);
    const ans = deterministicAskAnswer('Who is the top scorer?', stats);
    expect(ans.answer).toContain('tied as top scorers in the match with 10 runs');
    expect(ans.answer).toContain('R. Sharma');
    expect(ans.answer).toContain('S. Yadav');
    expect(verifyNumbersGrounded(ans.answer, stats)).toBe(true);
  });
});
