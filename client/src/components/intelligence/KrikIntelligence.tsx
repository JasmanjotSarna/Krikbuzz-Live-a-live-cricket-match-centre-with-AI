import React, { useMemo, useState } from 'react';
import { Mic, Send } from 'lucide-react';
import { api } from '../../api';
import type { Match } from '../../types';
import type { InningsComputed } from '../../utils/cricket';

interface KrikIntelligenceProps {
  matchId: string;
  match: Match | null;
  innings1: InningsComputed;
  innings2: InningsComputed;
}

export function KrikIntelligence({
  matchId,
  match,
  innings1,
  innings2,
}: KrikIntelligenceProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [askedQ, setAskedQ] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = match?.current_innings === 2 ? innings2 : innings1;

  // Deterministic live insights computed directly from delivery data
  const insights = useMemo(() => {
    const list: string[] = [];
    const recentOvers = active.overSummaries.slice(-4);
    if (recentOvers.length > 0) {
      const r = recentOvers.reduce((s, o) => s + o.runs, 0);
      const w = recentOvers.reduce((s, o) => s + o.wickets, 0);
      list.push(
        `Last ${recentOvers.length} over${recentOvers.length > 1 ? 's' : ''}: ${r} runs for ${w} wicket${w === 1 ? '' : 's'}.`
      );
    }
    if (active.bowlers.length > 0) {
      const bestEcon = [...active.bowlers].sort((a, b) => a.economy - b.economy)[0];
      list.push(
        `Most economical: ${bestEcon.name} (${bestEcon.economy.toFixed(2)} RPO in ${bestEcon.overs} ov).`
      );
    }
    if (active.runs > 0) {
      const bdyRuns = active.distribution.fours * 4 + active.distribution.sixes * 6;
      const pct = Math.round((bdyRuns / active.runs) * 100);
      list.push(`Boundary share: ${pct}% of runs (${active.distribution.fours}×4, ${active.distribution.sixes}×6).`);
    }
    return list;
  }, [active]);

  // Dynamic contextual questions based on match state
  const suggestions = useMemo(() => {
    const base = [
      'Who is the top scorer?',
      'Which bowler has the most wickets?',
      'What is the current run rate?',
    ];
    if (match?.current_innings === 2) {
      base.push('How is the chase progressing?');
      base.push('Who is the top scorer in the second innings?');
    } else {
      base.push('What happened in the last 4 overs?');
      base.push('How many boundaries and extras?');
    }
    return base;
  }, [match?.current_innings]);

  const SpeechRecognition =
    typeof window !== 'undefined'
      ? (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition
      : undefined;

  async function submitQuestion(q: string) {
    const trimmed = q.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setAskedQ(trimmed);
    try {
      const res = await api.askMatch(matchId, trimmed);
      setAnswer(res.answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to query match intelligence');
    } finally {
      setLoading(false);
    }
  }

  function handleVoice() {
    if (!SpeechRecognition) return;
    const rec = new SpeechRecognition() as {
      lang: string;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      start: () => void;
    };
    rec.lang = 'en-US';
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript;
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    rec.start();
  }

  return (
    <section className="side-module" aria-labelledby="intel-heading">
      <div className="side-module-head">
        <h2 id="intel-heading" className="section-title">
          KRIK INTELLIGENCE
        </h2>
        <span className="grounding-tag">DATA-GROUNDED</span>
      </div>

      {insights.length > 0 && (
        <div className="insight-stack" aria-label="Calculated match insights">
          {insights.map((line, i) => (
            <div key={i} className="insight-card">
              <span className="insight-label">CALC</span>
              <span>{line}</span>
            </div>
          ))}
        </div>
      )}

      <div className="intel-suggestions" aria-label="Suggested match questions">
        {suggestions.map((q) => (
          <button
            key={q}
            type="button"
            className="suggestion-pill"
            onClick={() => {
              setQuestion(q);
              void submitQuestion(q);
            }}
          >
            {q}
          </button>
        ))}
      </div>

      <form
        className="compact-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
      >
        <label htmlFor="intel-input" className="sr-only">
          Ask match intelligence
        </label>
        <input
          id="intel-input"
          className="field-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scorers, bowlers, overs..."
        />
        {SpeechRecognition && (
          <button
            type="button"
            className="icon-btn"
            onClick={handleVoice}
            aria-label="Ask by voice"
            title="Ask by voice"
          >
            <Mic size={16} />
          </button>
        )}
        <button type="submit" className="btn-accent" disabled={loading} aria-label="Submit question">
          {loading ? '...' : <Send size={15} />}
        </button>
      </form>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {answer && (
        <div className="intel-answer" aria-live="polite">
          {askedQ && <div className="intel-q">{askedQ}</div>}
          <div className="intel-a">{answer}</div>
        </div>
      )}
    </section>
  );
}
