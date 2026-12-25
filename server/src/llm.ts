import type { Ball } from './types.js';
import type { CompactMatchStats } from './scoring.js';
import { isLocallyBlocked } from './moderation.js';
import { logger } from './logger.js';

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  overs: string;
  innings: number;
}

const GEMINI_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
];

const CIRCUIT_BREAKER_MS = 60_000;
let rateLimitedUntil = 0;

export function resetGeminiCircuitBreaker() {
  rateLimitedUntil = 0;
}

export function isGeminiCircuitOpen(now = Date.now()): boolean {
  return now < rateLimitedUntil;
}

async function callGemini(
  apiKey: string,
  prompt: string,
  timeoutMs: number
): Promise<string | null> {
  if (isGeminiCircuitOpen()) {
    return null;
  }

  const deadline = Date.now() + timeoutMs;

  for (const model of GEMINI_MODELS) {
    const remaining = deadline - Date.now();
    if (remaining <= 200) break;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await fetch(`${endpoint}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 256,
          },
        }),
      });
      if (!res.ok) {
        logger.warn('Gemini API non-OK response', { model, status: res.status });
        if (res.status === 429) {
          rateLimitedUntil = Date.now() + CIRCUIT_BREAKER_MS;
          logger.warn('Gemini 429 circuit breaker opened for 60s');
          return null;
        }
        if (res.status === 404) {
          continue; // Try next flash-lite model
        }
        return null;
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text) return text;
    } catch (err) {
      logger.warn('Gemini API call failed or timed out', {
        model,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export function deterministicCommentary(ball: Ball, snapshot: ScoreSnapshot): string {
  const overLabel = `${ball.over - 1}.${ball.ball_in_over}`;
  if (ball.wicket) {
    return `${overLabel}: WICKET! ${ball.player_out || ball.batter} is out (${ball.wicket_kind || 'out'}) off ${ball.bowler}. Score ${snapshot.runs}/${snapshot.wickets} (${snapshot.overs}).`;
  }
  if (ball.extra_type === 'wide') {
    return `${overLabel}: Wide ball from ${ball.bowler}, ${ball.extras} extra run(s). Score ${snapshot.runs}/${snapshot.wickets}.`;
  }
  if (ball.extra_type === 'no-ball') {
    return `${overLabel}: No-ball from ${ball.bowler}! ${ball.runs_bat + ball.extras} run(s) added. Score ${snapshot.runs}/${snapshot.wickets}.`;
  }
  if (ball.runs_bat === 6) {
    return `${overLabel}: SIX! ${ball.batter} launches ${ball.bowler} over the ropes! Score ${snapshot.runs}/${snapshot.wickets}.`;
  }
  if (ball.runs_bat === 4) {
    return `${overLabel}: FOUR! ${ball.batter} finds the boundary off ${ball.bowler}. Score ${snapshot.runs}/${snapshot.wickets}.`;
  }
  if (ball.runs_bat === 0 && ball.extras === 0) {
    return `${overLabel}: Dot ball, ${ball.bowler} keeps ${ball.batter} quiet. Score ${snapshot.runs}/${snapshot.wickets}.`;
  }
  return `${overLabel}: ${ball.batter} takes ${ball.runs_bat + ball.extras} run(s) off ${ball.bowler}. Score ${snapshot.runs}/${snapshot.wickets}.`;
}

export async function generateBallCommentary(
  apiKey: string | undefined,
  ball: Ball,
  snapshot: ScoreSnapshot,
  hasWatchers = true
): Promise<{ text: string; mode: 'ai' | 'template' }> {
  const fallback = deterministicCommentary(ball, snapshot);
  if (!apiKey || !hasWatchers || isGeminiCircuitOpen()) {
    return { text: fallback, mode: 'template' };
  }

  const input = {
    over: `${ball.over - 1}.${ball.ball_in_over}`,
    batter: ball.batter,
    bowler: ball.bowler,
    runs_bat: ball.runs_bat,
    extras: ball.extras,
    extra_type: ball.extra_type,
    wicket: ball.wicket,
    wicket_kind: ball.wicket_kind,
    player_out: ball.player_out,
    score: `${snapshot.runs}/${snapshot.wickets} (${snapshot.overs} ov, inn ${snapshot.innings})`,
  };

  const prompt = [
    'Write ONE vivid cricket commentary sentence (max 25 words) for this single delivery.',
    'STRICT RULE: Use ONLY facts in the JSON below. Do NOT invent any players, speeds, shot types, or stats not present.',
    JSON.stringify(input),
  ].join('\n');

  const generated = await callGemini(apiKey, prompt, 5000);
  if (!generated) {
    return { text: fallback, mode: 'template' };
  }
  return { text: generated.replace(/\s+/g, ' ').slice(0, 240), mode: 'ai' };
}

export async function moderateChatMessage(
  apiKey: string | undefined,
  text: string
): Promise<{ allowed: boolean; reason?: string }> {
  if (isLocallyBlocked(text)) {
    return { allowed: false, reason: 'Blocked by local safety filter' };
  }
  if (!apiKey) {
    return { allowed: true };
  }

  const prompt = [
    'Classify this cricket fan chat message for abuse, hate speech, threats, slurs, or spam.',
    'Reply with ONLY one word: ALLOW or BLOCK.',
    `Message: ${JSON.stringify(text)}`,
  ].join('\n');

  const verdict = await callGemini(apiKey, prompt, 3000);
  if (!verdict) {
    // Fail open only for non-obvious text when LLM times out
    return { allowed: true };
  }
  if (verdict.toUpperCase().includes('BLOCK')) {
    return { allowed: false, reason: 'Flagged by AI moderation' };
  }
  return { allowed: true };
}

export function extractNumbers(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) || [];
}

export function collectAllowedNumbers(stats: CompactMatchStats): Set<string> {
  const allowed = new Set<string>();
  const walk = (val: unknown) => {
    if (typeof val === 'number') {
      allowed.add(String(val));
      // Also allow integer part and formatted decimals if overs/rates
      allowed.add(String(Math.floor(val)));
    } else if (typeof val === 'string') {
      for (const n of extractNumbers(val)) {
        allowed.add(n);
      }
      // Support "O.B" overs split as well
      if (/^\d+\.\d+$/.test(val)) {
        const [o, b] = val.split('.');
        allowed.add(o);
        allowed.add(b);
      }
    } else if (Array.isArray(val)) {
      val.forEach(walk);
    } else if (val && typeof val === 'object') {
      for (const [k, v] of Object.entries(val)) {
        for (const n of extractNumbers(k)) {
          allowed.add(n);
        }
        walk(v);
      }
    }
  };
  walk(stats);
  return allowed;
}

export function verifyNumbersGrounded(answer: string, stats: CompactMatchStats): boolean {
  const allowed = collectAllowedNumbers(stats);
  const nums = extractNumbers(answer);
  for (const num of nums) {
    if (!allowed.has(num)) {
      return false;
    }
  }
  return true;
}

const REFUSAL_MSG = "I can only answer from this match's recorded data.";

function parseExplicitInnings(q: string): number | null {
  if (/\b(1st|first)\s*innings|\binnings\s*1\b|\bbatting\s*first\b/i.test(q)) {
    return 1;
  }
  if (/\b(2nd|second)\s*innings|\binnings\s*2\b|\bchasing\s*(side|team|innings)?\b/i.test(q)) {
    return 2;
  }
  return null;
}

function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

export function deterministicAskAnswer(
  question: string,
  stats: CompactMatchStats
): { matched: boolean; answer: string } {
  const q = question.toLowerCase();
  const explicitInn = parseExplicitInnings(q);
  const currentInn =
    (explicitInn ? stats.innings.find((i) => i.innings === explicitInn) : undefined) ||
    stats.innings.find((i) => i.innings === stats.currentInnings) ||
    stats.innings[stats.innings.length - 1];

  // Unanswerable topics
  if (
    /\b(weather|rain|forecast|pitch report|toss|who will win|predict|prediction|bet|odds|opinion|best player ever|virat|dhoni|kohli|tomorrow)\b/i.test(
      q
    )
  ) {
    return { matched: true, answer: REFUSAL_MSG };
  }

  if (explicitInn && !stats.innings.some((i) => i.innings === explicitInn)) {
    return { matched: true, answer: `Innings ${explicitInn} has not started yet.` };
  }

  if (!currentInn || (currentInn.overs === '0.0' && currentInn.runs === 0 && stats.matchTopScorers.length === 0)) {
    return { matched: true, answer: 'No balls have been recorded yet in this match.' };
  }

  // Top scorer: match-wide by default, or specific innings if explicitly requested
  if (/\b(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*scorer)\b/i.test(q)) {
    if (explicitInn) {
      const list = currentInn.topScorers;
      if (list.length === 0) return { matched: true, answer: REFUSAL_MSG };
      const topRuns = list[0].runs;
      const tied = list.filter((b) => b.runs === topRuns);
      if (tied.length > 1) {
        const names = tied.map((b) => `${b.name} (${b.runs} runs off ${b.balls} balls)`).join(' and ');
        return {
          matched: true,
          answer: `${names} are tied as top scorers in innings ${explicitInn} with ${topRuns} runs.`,
        };
      }
      const top = list[0];
      return {
        matched: true,
        answer: `${top.name} is the top scorer in innings ${explicitInn} with ${plural(top.runs, 'run')} off ${plural(top.balls, 'ball')} (${plural(top.fours, 'four')}, ${plural(top.sixes, 'six', 'sixes')}).`,
      };
    }

    const list = stats.matchTopScorers;
    if (list.length === 0) return { matched: true, answer: REFUSAL_MSG };
    const topRuns = list[0].runs;
    const tied = list.filter((b) => b.runs === topRuns);

    const innLeaders = stats.innings
      .filter((i) => i.topScorers.length > 0)
      .map((i) => {
        const l = i.topScorers[0];
        return `Innings ${i.innings}: ${l.name} ${l.runs}${l.out ? '' : '*'}`;
      })
      .join('. ');
    const leaderSentence = innLeaders ? ` ${innLeaders}.` : '';

    if (tied.length > 1) {
      const names = tied.map((b) => b.name).join(' and ');
      return {
        matched: true,
        answer: `${names} are tied as top scorers in the match with ${topRuns} runs.${leaderSentence}`,
      };
    }

    const top = list[0];
    return {
      matched: true,
      answer: `${top.name} is the top scorer in the match with ${plural(top.runs, 'run')} off ${plural(top.balls, 'ball')} (${plural(top.fours, 'four')}, ${plural(top.sixes, 'six', 'sixes')}).${leaderSentence}`,
    };
  }

  if (/\b(run\s*rate|rr|scoring\s*rate)\b/i.test(q)) {
    return {
      matched: true,
      answer: `The run rate in innings ${currentInn.innings} is ${currentInn.runRate} (${currentInn.runs}/${currentInn.wickets} in ${currentInn.overs} overs).`,
    };
  }

  // Wickets / best bowler: match-wide by default, or specific innings if explicitly requested
  if (/\b(wicket|bowler|most\s*wickets|top\s*bowler|best\s*bowler)\b/i.test(q)) {
    if (explicitInn) {
      const list = currentInn.wicketsByBowler;
      if (list.length === 0) {
        return {
          matched: true,
          answer: `${currentInn.wickets} wickets have fallen in innings ${explicitInn}.`,
        };
      }
      const topW = list[0].wickets;
      const tied = list.filter((b) => b.wickets === topW && topW > 0);
      if (tied.length > 1) {
        const names = tied.map((b) => `${b.name} (${b.wickets}/${b.runs})`).join(' and ');
        return {
          matched: true,
          answer: `${currentInn.wickets} wickets have fallen in innings ${explicitInn}. Leading bowlers: ${names}.`,
        };
      }
      const topBowler = list[0];
      return {
        matched: true,
        answer: `${currentInn.wickets} wickets have fallen in innings ${explicitInn}. Leading bowler: ${topBowler.name} (${topBowler.wickets} wickets for ${topBowler.runs} runs in ${topBowler.overs} overs).`,
      };
    }

    const list = stats.matchWicketsByBowler;
    if (list.length === 0) {
      return {
        matched: true,
        answer: `${stats.totalWickets} wickets have fallen in the match.`,
      };
    }
    const topW = list[0].wickets;
    const tied = list.filter((b) => b.wickets === topW && topW > 0);
    if (tied.length > 1) {
      const names = tied.map((b) => `${b.name} (${b.wickets}/${b.runs})`).join(' and ');
      return {
        matched: true,
        answer: `${stats.totalWickets} wickets have fallen in the match. Leading bowlers: ${names}.`,
      };
    }
    const topBowler = list[0];
    return {
      matched: true,
      answer: `${stats.totalWickets} wickets have fallen in the match. Leading bowler: ${topBowler.name} (${topBowler.wickets} wickets for ${topBowler.runs} runs in ${topBowler.overs} overs).`,
    };
  }

  if (/\b(score|total|target|runs|overs)\b/i.test(q)) {
    const targetText =
      stats.targetRuns !== null ? ` Target is ${stats.targetRuns} runs.` : '';
    return {
      matched: true,
      answer: `Innings ${currentInn.innings} score is ${currentInn.runs}/${currentInn.wickets} in ${currentInn.overs} overs (run rate ${currentInn.runRate}).${targetText}`,
    };
  }

  if (/\b(most\s*sixes)\b/i.test(q) && !explicitInn) {
    const bySixes = [...stats.matchTopScorers].sort((a, b) => b.sixes - a.sixes || b.runs - a.runs);
    if (bySixes.length > 0 && bySixes[0].sixes > 0) {
      const maxSixes = bySixes[0].sixes;
      const tied = bySixes.filter((b) => b.sixes === maxSixes);
      const names = tied.map((b) => b.name).join(' and ');
      return {
        matched: true,
        answer: `${names} hit the most sixes in the match with ${maxSixes} sixes (${stats.totalSixes} total sixes in the match).`,
      };
    }
  }

  if (/\b(highest\s*partnership)\b/i.test(q) && !explicitInn) {
    return {
      matched: true,
      answer: `The highest partnership in the match is ${stats.highestPartnership.runs} runs (in innings ${stats.highestPartnership.innings}).`,
    };
  }

  if (/\b(partnership|extras|boundar|fours|sixes)\b/i.test(q)) {
    if (explicitInn) {
      return {
        matched: true,
        answer: `Innings ${currentInn.innings}: ${currentInn.fours} fours, ${currentInn.sixes} sixes, ${currentInn.extras} extras, current partnership ${currentInn.currentPartnershipRuns} runs.`,
      };
    }
    return {
      matched: true,
      answer: `Match totals: ${stats.totalFours} fours, ${stats.totalSixes} sixes, ${stats.totalExtras} extras, highest partnership ${stats.highestPartnership.runs} runs.`,
    };
  }

  return {
    matched: false,
    answer: `Innings ${currentInn.innings} is ${currentInn.runs}/${currentInn.wickets} in ${currentInn.overs} overs (RR ${currentInn.runRate}).`,
  };
}

export async function askTheMatch(
  apiKey: string | undefined,
  question: string,
  stats: CompactMatchStats
): Promise<string> {
  const det = deterministicAskAnswer(question, stats);
  if (det.matched) {
    return det.answer;
  }

  if (!apiKey) {
    return REFUSAL_MSG;
  }

  const prompt = [
    'You are a strict cricket match stats assistant.',
    'Answer the user question using ONLY the JSON stats below.',
    `If the question cannot be answered from the JSON (e.g. weather, future predictions, players not in the JSON, opinions), reply with exactly: "${REFUSAL_MSG}"`,
    'Keep the answer under 50 words.',
    `Stats JSON: ${JSON.stringify(stats)}`,
    `Question: ${question}`,
  ].join('\n');

  const raw = await callGemini(apiKey, prompt, 6000);
  if (!raw) {
    return det.answer;
  }
  if (!verifyNumbersGrounded(raw, stats)) {
    logger.warn('LLM answer failed number grounding check, falling back to deterministic');
    return det.answer;
  }
  return raw;
}

export async function generateInningsSummary(
  apiKey: string | undefined,
  inningsNumber: number,
  stats: CompactMatchStats
): Promise<{ summary: string; highlights: string[] }> {
  const inn = stats.innings.find((i) => i.innings === inningsNumber);
  if (!inn) {
    return {
      summary: `Innings ${inningsNumber} concluded.`,
      highlights: [
        `Innings ${inningsNumber} completed.`,
        `No deliveries recorded.`,
        `Match continues.`,
      ],
    };
  }

  const topBatter = inn.topScorers[0];
  const topBowler = inn.wicketsByBowler[0];
  const fallbackHighlights = [
    `Total: ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}).`,
    topBatter
      ? `Top scorer: ${topBatter.name} with ${topBatter.runs} (${topBatter.balls}b, ${topBatter.fours}x4, ${topBatter.sixes}x6).`
      : `Boundaries: ${inn.fours} fours and ${inn.sixes} sixes.`,
    topBowler
      ? `Best bowling: ${topBowler.name} took ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs.`
      : `Extras conceded: ${inn.extras}.`,
  ];
  const fallbackSummary = `Innings ${inningsNumber} finished at ${inn.runs}/${inn.wickets} (${inn.overs} overs).`;

  if (!apiKey) {
    return { summary: fallbackSummary, highlights: fallbackHighlights };
  }

  const prompt = [
    `Summarize innings ${inningsNumber} in JSON: {"summary": string, "highlights": [string, string, string]}.`,
    'Provide EXACTLY 3 highlights using ONLY numbers and names from the stats JSON.',
    JSON.stringify(inn),
  ].join('\n');

  const raw = await callGemini(apiKey, prompt, 6000);
  if (!raw) {
    return { summary: fallbackSummary, highlights: fallbackHighlights };
  }

  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { summary: fallbackSummary, highlights: fallbackHighlights };
    }
    const parsed = JSON.parse(jsonMatch[0]) as { summary?: string; highlights?: string[] };
    if (
      typeof parsed.summary === 'string' &&
      Array.isArray(parsed.highlights) &&
      parsed.highlights.length === 3 &&
      verifyNumbersGrounded(parsed.summary + ' ' + parsed.highlights.join(' '), stats)
    ) {
      return {
        summary: parsed.summary,
        highlights: parsed.highlights.map(String),
      };
    }
  } catch {
    // Fall back to deterministic summary
  }
  return { summary: fallbackSummary, highlights: fallbackHighlights };
}
