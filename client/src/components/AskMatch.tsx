import React, { useState } from 'react';
import { api } from '../api';

const SUGGESTED_QUESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'What is the run rate?',
  'How many wickets have fallen?',
  'How many boundaries and extras?',
];

export function AskMatch({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    try {
      const res = await api.askMatch(matchId, trimmed);
      setAnswer(res.answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to ask match');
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
    <section className="card" aria-labelledby="ask-heading">
      <h2 id="ask-heading">Ask the Match (AI)</h2>
      <div className="suggested-chips">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            className="btn"
            style={{ fontSize: '0.75rem', padding: '0.25rem 0.55rem', minHeight: '30px' }}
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
        className="form-row"
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
      >
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          className="input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, batters, bowlers..."
        />
        {SpeechRecognition && (
          <button
            type="button"
            className="btn"
            onClick={handleVoice}
            aria-label="Ask by voice"
            title="Ask by voice"
          >
            🎙️
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={loading}>
          {loading ? '...' : 'Ask'}
        </button>
      </form>

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {answer && (
        <div
          aria-live="polite"
          style={{
            marginTop: '0.65rem',
            padding: '0.6rem 0.75rem',
            background: 'var(--surface-2)',
            borderRadius: '8px',
            fontSize: '0.88rem',
          }}
        >
          {answer}
        </div>
      )}
    </section>
  );
}
