import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  clearStoredAuth,
  getStoredAuth,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
} from './api';
import { computeClientScore } from './score';
import type {
  Ball,
  Bucket,
  ChatMessage,
  ConnectionState,
  InningsSummary,
  LeaderboardEntry,
  Match,
  User,
} from './types';
import { AuthScreen } from './components/AuthScreen';
import { AskMatch } from './components/AskMatch';
import { AdminSimulator } from './components/AdminSimulator';

function formatBallChip(b: Ball): { label: string; cls: string } {
  if (b.wicket) return { label: 'W', cls: 'chip chip-w' };
  if (b.extra_type === 'wide') return { label: `${b.extras}Wd`, cls: 'chip' };
  if (b.extra_type === 'no-ball') return { label: `${b.runs_bat + b.extras}Nb`, cls: 'chip' };
  if (b.runs_bat === 4) return { label: '4', cls: 'chip chip-4' };
  if (b.runs_bat === 6) return { label: '6', cls: 'chip chip-6' };
  return { label: String(b.runs_bat + b.extras), cls: 'chip' };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function App() {
  const initialAuth = useMemo(() => getStoredAuth(), []);
  const [token, setToken] = useState<string | null>(initialAuth.token);
  const [user, setUser] = useState<User | null>(initialAuth.user);

  const [match, setMatch] = useState<Match | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [simInfo, setSimInfo] = useState<{ running: boolean; intervalMs: number }>({
    running: true,
    intervalMs: 2500,
  });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connState, setConnState] = useState<ConnectionState>(
    navigator.onLine ? 'reconnecting' : 'offline'
  );

  // Predictions state
  const [lockedOvers, setLockedOvers] = useState<Set<string>>(new Set());
  const [predictedOvers, setPredictedOvers] = useState<Record<string, Bucket>>({});
  const [predStatus, setPredStatus] = useState<string | null>(null);
  const [predError, setPredError] = useState<string | null>(null);

  // Chat state
  const [chatText, setChatText] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatSending, setChatSending] = useState(false);

  // Mobile view tab
  const [mobileTab, setMobileTab] = useState<'feed' | 'predict' | 'chat' | 'ask'>('feed');

  // Push notification state
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);

  const matchId = 'demo';

  const loadInitialData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [detail, ballsRes, lbRes, chatRes] = await Promise.all([
        api.getMatchDetail(matchId),
        api.getBalls(matchId, 0),
        api.getLeaderboard(matchId),
        api.getChat(matchId),
      ]);
      setMatch(detail.match);
      setSimInfo(detail.simulator);
      setSummaries(
        detail.summaries.map((s) => ({
          id: `${detail.match.id}-${s.innings}`,
          match_id: detail.match.id,
          generation: detail.match.generation,
          innings: s.innings,
          summary: s.summary,
          highlights: s.highlights,
          created_at: '',
        }))
      );
      setBalls(ballsRes.balls);
      if (ballsRes.balls.length > 0) {
        lastSeqRef.current = ballsRes.balls[ballsRes.balls.length - 1].seq;
      }
      setLeaderboard(lbRes.leaderboard);
      setChatMessages(chatRes.messages);
      saveOfflineSnapshot({ match: detail.match, balls: ballsRes.balls });
    } catch (err) {
      const offline = loadOfflineSnapshot();
      if (offline) {
        setMatch(offline.match);
        setBalls(offline.balls);
        setConnState('offline');
      } else {
        setLoadError(err instanceof Error ? err.message : 'Failed to load match');
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  // WebSocket with exponential backoff + jitter & since=lastSeq replay
  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    function connect() {
      if (cancelled) return;
      if (!navigator.onLine) {
        setConnState('offline');
        return;
      }
      setConnState('reconnecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?matchId=${matchId}&since=${lastSeqRef.current}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        setConnState('live');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'ball') {
            const ball = msg as Ball;
            if (ball.seq <= lastSeqRef.current) return;
            lastSeqRef.current = ball.seq;
            setBalls((prev) => {
              if (prev.some((b) => b.seq === ball.seq)) return prev;
              const next = [...prev, ball];
              setMatch((currMatch) => {
                if (currMatch) {
                  saveOfflineSnapshot({ match: currMatch, balls: next });
                }
                return currMatch;
              });
              return next;
            });
            setMatch((m) =>
              m
                ? {
                    ...m,
                    current_innings: ball.innings,
                    generation: ball.generation,
                  }
                : m
            );
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.text } : b))
            );
          } else if (msg.type === 'leaderboard') {
            setLeaderboard(msg.leaderboard);
          } else if (msg.type === 'chat') {
            setChatMessages((prev) => [...prev.slice(-49), msg.message as ChatMessage]);
          } else if (msg.type === 'over_locked') {
            setLockedOvers((prev) => new Set(prev).add(`${msg.innings}:${msg.over}`));
          } else if (msg.type === 'innings_summary') {
            setSummaries((prev) => [...prev, msg.summary as InningsSummary]);
          } else if (msg.type === 'match_reset') {
            setMatch((m) =>
              m ? { ...m, generation: msg.generation, current_innings: 1, target_runs: null } : m
            );
            setSummaries([]);
            setLockedOvers(new Set());
            setPredictedOvers({});
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setConnState(navigator.onLine ? 'reconnecting' : 'offline');
        const attempt = reconnectAttemptRef.current;
        reconnectAttemptRef.current += 1;
        const base = Math.min(15000, 500 * Math.pow(2, attempt));
        const jitter = Math.floor(Math.random() * 400);
        reconnectTimerRef.current = window.setTimeout(connect, base + jitter);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    const handleOnline = () => {
      connect();
    };
    const handleOffline = () => {
      setConnState('offline');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      wsRef.current?.close();
    };
  }, [token]);

  if (!token || !user) {
    return (
      <AuthScreen
        onAuthenticated={(newToken, newUser) => {
          setToken(newToken);
          setUser(newUser);
        }}
      />
    );
  }

  const currentGeneration = match?.generation || 1;
  const genBalls = balls.filter((b) => b.generation === currentGeneration);
  const currentInnings = match?.current_innings || 1;
  const score = computeClientScore(genBalls, currentInnings);
  const oversLimit = match?.overs_per_innings || 20;
  const ballsRemaining = Math.max(0, oversLimit * 6 - score.legalBalls);
  const runsNeeded =
    currentInnings === 2 && match?.target_runs !== null && match?.target_runs !== undefined
      ? Math.max(0, match.target_runs - score.runs)
      : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining > 0
      ? Number((runsNeeded / (ballsRemaining / 6)).toFixed(2))
      : null;
  const chasePercent =
    currentInnings === 2 && match?.target_runs
      ? Math.min(100, Math.round((score.runs / match.target_runs) * 100))
      : null;
  const nextPredictOver =
    score.legalBalls % 6 === 0 && score.legalBalls > 0
      ? score.currentOverNumber + 1
      : score.currentOverNumber + (genBalls.some((b) => b.innings === currentInnings && b.over === score.currentOverNumber) ? 1 : 0);

  const predictKey = `${currentInnings}:${nextPredictOver}`;
  const isPredictLocked =
    lockedOvers.has(predictKey) ||
    genBalls.some((b) => b.innings === currentInnings && b.over === nextPredictOver) ||
    nextPredictOver > (match?.overs_per_innings || 20);

  async function handlePredict(bucket: Bucket) {
    setPredError(null);
    setPredStatus(null);
    try {
      await api.predict(matchId, currentInnings, nextPredictOver, bucket);
      setPredictedOvers((prev) => ({ ...prev, [predictKey]: bucket }));
      setPredStatus(`Locked in "${bucket}" for Over ${nextPredictOver}`);
    } catch (err) {
      setPredError(err instanceof Error ? err.message : 'Prediction failed');
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (!trimmed) return;
    setChatError(null);
    setChatSending(true);
    try {
      await api.postChat(matchId, trimmed);
      setChatText('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setChatSending(false);
    }
  }

  async function handleEnablePush() {
    setPushMsg(null);
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        setPushMsg('Push notifications are not supported in this browser.');
        return;
      }
      const { publicKey } = await api.getVapidKey();
      if (!publicKey) {
        setPushMsg('Server VAPID keys are not configured.');
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushMsg('Notification permission denied.');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      });
      await api.subscribePush(sub.toJSON());
      setPushEnabled(true);
      setPushMsg('Wicket alerts enabled!');
    } catch (err) {
      setPushMsg(err instanceof Error ? err.message : 'Could not subscribe');
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span aria-hidden="true">🏏</span>
          <span>Krikbuzz Live</span>
          <span className="brand-pill">AI Match Centre</span>
        </div>
        <div className="topbar-actions">
          <span
            className={`badge ${
              connState === 'live'
                ? 'badge-live'
                : connState === 'reconnecting'
                  ? 'badge-reconnecting'
                  : 'badge-offline'
            }`}
            role="status"
          >
            {connState === 'live' && <span className="live-dot" aria-hidden="true" />}
            {connState === 'live' ? 'Live' : connState === 'reconnecting' ? '↻ Reconnecting' : '✕ Offline'}
          </span>
          <button
            type="button"
            className="btn"
            style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem', minHeight: '32px' }}
            onClick={() => void handleEnablePush()}
          >
            {pushEnabled ? '🔔 Alerts On' : '🔕 Wicket Alerts'}
          </button>
          <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>{user.name}</span>
          <button
            type="button"
            className="btn"
            style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem', minHeight: '32px' }}
            onClick={() => {
              clearStoredAuth();
              setToken(null);
              setUser(null);
            }}
          >
            Log out
          </button>
        </div>
      </header>

      {connState === 'offline' && (
        <div className="banner-offline" role="status">
          You are offline. Showing the last cached scorecard; live updates will resume automatically when reconnected.
        </div>
      )}

      {pushMsg && (
        <div className="banner-offline" role="status" style={{ borderColor: 'var(--accent)', color: '#bbf7d0' }}>
          {pushMsg}
        </div>
      )}

      {loading ? (
        <div className="card" aria-busy="true">
          <div className="skeleton" style={{ width: '60%', height: '1.5rem' }} />
          <div className="skeleton" style={{ width: '40%', height: '2.2rem' }} />
          <div className="skeleton" style={{ width: '100%', height: '4rem' }} />
        </div>
      ) : loadError ? (
        <div className="card" role="alert">
          <p className="error-text">{loadError}</p>
          <button type="button" className="btn btn-primary" onClick={() => void loadInitialData()}>
            Retry
          </button>
        </div>
      ) : (
        <main className="grid-layout">
          <div>
            {/* Live Scoreboard */}
            <section className="card card-hero" aria-labelledby="scoreboard-heading" aria-live="polite">
              <h2 id="scoreboard-heading">
                <span className="match-teams">
                  <span>{match?.team_a || 'Team A'}</span>
                  <span className="vs-pill">VS</span>
                  <span>{match?.team_b || 'Team B'}</span>
                </span>
                <span className="stat-pill">Innings {currentInnings}</span>
              </h2>

              <div className="scoreboard-hero">
                <div className="score-big">
                  {score.runs}/{score.wickets}
                  <span className="score-overs">({score.overs} ov)</span>
                </div>
                <div className="stat-pills">
                  <span className="stat-pill">
                    CRR <strong>{score.runRate}</strong>
                  </span>
                  {match?.target_runs ? (
                    <span className="stat-pill">
                      Target <strong>{match.target_runs}</strong>
                    </span>
                  ) : null}
                  {requiredRunRate !== null ? (
                    <span className="stat-pill">
                      RRR <strong>{requiredRunRate}</strong>
                    </span>
                  ) : null}
                </div>
              </div>

              {chasePercent !== null && runsNeeded !== null && (
                <div className="chase-bar-wrap">
                  <div className="chase-bar-label">
                    <span>Chase Progress</span>
                    <span>
                      Need <strong>{runsNeeded}</strong> off <strong>{ballsRemaining}</strong> balls
                    </span>
                  </div>
                  <div className="chase-bar-track">
                    <div className="chase-bar-fill" style={{ width: `${chasePercent}%` }} />
                  </div>
                </div>
              )}

              <div>
                <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                  Over {score.currentOverNumber}
                </div>
                <div className="over-chips" aria-label="Current over deliveries">
                  {score.currentOverBalls.length === 0 ? (
                    <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                      Waiting for first ball...
                    </span>
                  ) : (
                    score.currentOverBalls.map((b) => {
                      const chip = formatBallChip(b);
                      return (
                        <span key={b.seq} className={chip.cls}>
                          {chip.label}
                        </span>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="stats-grid">
                <div className="table-panel">
                  <table className="mini-table" aria-label="Batters">
                    <thead>
                      <tr>
                        <th>Batter</th>
                        <th>R</th>
                        <th>B</th>
                        <th>SR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {score.batters.slice(-4).map((bt) => (
                        <tr key={bt.name}>
                          <td>
                            {bt.name}
                            {bt.out ? ' (out)' : ' 🏏'}
                          </td>
                          <td><strong>{bt.runs}</strong></td>
                          <td>{bt.balls}</td>
                          <td>{bt.strikeRate}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="table-panel">
                  <table className="mini-table" aria-label="Bowlers">
                    <thead>
                      <tr>
                        <th>Bowler</th>
                        <th>O</th>
                        <th>R</th>
                        <th>W</th>
                      </tr>
                    </thead>
                    <tbody>
                      {score.bowlers.slice(-3).map((bw) => (
                        <tr key={bw.name}>
                          <td>{bw.name}</td>
                          <td>{bw.overs}</td>
                          <td>{bw.runs}</td>
                          <td><strong>{bw.wickets}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {summaries.map((sum) => (
                <div key={sum.innings} className="summary-box">
                  <strong>Innings {sum.innings} Summary:</strong> {sum.summary}
                  <ul style={{ margin: '0.35rem 0 0 1.1rem', padding: 0, fontSize: '0.82rem' }}>
                    {sum.highlights.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>

            {/* Mobile section tabs */}
            <nav className="mobile-tabs" role="tablist" aria-label="Match sections">
              {(
                [
                  ['feed', 'Commentary'],
                  ['predict', 'Predict & Rank'],
                  ['ask', 'Ask AI'],
                  ['chat', 'Fan Chat'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === key}
                  className="tab-btn"
                  onClick={() => setMobileTab(key)}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* Ball-by-ball feed */}
            <section
              className={`card ${mobileTab !== 'feed' ? 'mobile-panel-hidden' : ''}`}
              aria-labelledby="feed-heading"
            >
              <h2 id="feed-heading">
                <span>Ball-by-Ball Commentary</span>
                <span style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                  {genBalls.length} balls
                </span>
              </h2>
              <div className="ball-list" aria-live="polite">
                {genBalls.length === 0 ? (
                  <p style={{ color: 'var(--muted)', fontSize: '0.88rem', margin: 0 }}>
                    No deliveries bowled yet. Waiting for the action to start!
                  </p>
                ) : (
                  [...genBalls]
                    .reverse()
                    .slice(0, 40)
                    .map((b) => {
                      const chip = formatBallChip(b);
                      const itemTone = b.wicket
                        ? 'ball-item-w'
                        : b.runs_bat === 6
                          ? 'ball-item-6'
                          : b.runs_bat === 4
                            ? 'ball-item-4'
                            : '';
                      return (
                        <article key={b.seq} className={`ball-item ${itemTone}`}>
                          <div className="ball-header">
                            <span>
                              <span className="over-tag">
                                {b.over - 1}.{b.ball_in_over}
                              </span>
                              {b.bowler} to {b.batter}
                            </span>
                            <span className={chip.cls}>{chip.label}</span>
                          </div>
                          <p className="ball-commentary">
                            {b.commentary ||
                              (b.wicket
                                ? `WICKET! ${b.player_out || b.batter} (${b.wicket_kind || 'out'})`
                                : `${b.runs_bat + b.extras} run(s)`)}
                          </p>
                        </article>
                      );
                    })
                )}
              </div>
            </section>
          </div>

          <div>
            {/* Admin Simulator */}
            {user.role === 'admin' && (
              <AdminSimulator
                matchId={matchId}
                initialRunning={simInfo.running}
                initialIntervalMs={simInfo.intervalMs}
              />
            )}

            {/* Over Predictions */}
            <div className={mobileTab !== 'predict' ? 'mobile-panel-hidden' : ''}>
              <section className="card" aria-labelledby="predict-heading">
                <h2 id="predict-heading">
                  <span>Predict Over {nextPredictOver}</span>
                  <span className="stat-pill">Inn {currentInnings}</span>
                </h2>
                <p style={{ fontSize: '0.83rem', color: 'var(--muted)', margin: '0 0 0.5rem 0' }}>
                  Exact bucket = 10 pts · Adjacent = 3 pts. Locks on the 1st ball of the over.
                </p>
                <div className="bucket-grid">
                  {(['0-5', '6-10', '11+'] as Bucket[]).map((bucket) => {
                    const chosen = predictedOvers[predictKey] === bucket;
                    return (
                      <button
                        key={bucket}
                        type="button"
                        className={`btn ${chosen ? 'btn-primary' : ''}`}
                        disabled={isPredictLocked || Boolean(predictedOvers[predictKey])}
                        onClick={() => void handlePredict(bucket)}
                      >
                        {bucket} runs
                      </button>
                    );
                  })}
                </div>
                {isPredictLocked && !predictedOvers[predictKey] && (
                  <p style={{ fontSize: '0.8rem', color: 'var(--warn)', marginTop: '0.45rem', marginBottom: 0 }}>
                    Over {nextPredictOver} is locked.
                  </p>
                )}
                {predStatus && <p className="success-text">{predStatus}</p>}
                {predError && (
                  <p className="error-text" role="alert">
                    {predError}
                  </p>
                )}
              </section>

              {/* Leaderboard */}
              <section className="card" aria-labelledby="lb-heading">
                <h2 id="lb-heading">Prediction Leaderboard</h2>
                {leaderboard.length === 0 ? (
                  <p style={{ color: 'var(--muted)', fontSize: '0.84rem', margin: 0 }}>
                    No scored predictions yet.
                  </p>
                ) : (
                  <table className="mini-table" aria-label="Leaderboard">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Fan</th>
                        <th>Pts</th>
                        <th>Picks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaderboard.map((entry, idx) => (
                        <tr key={entry.user_id}>
                          <td>{idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}</td>
                          <td>{entry.name}</td>
                          <td>
                            <strong>{entry.total_points}</strong>
                          </td>
                          <td>{entry.predictions_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>

            {/* Ask the Match */}
            <div className={mobileTab !== 'ask' ? 'mobile-panel-hidden' : ''}>
              <AskMatch matchId={matchId} />
            </div>

            {/* Fan Chat */}
            <section
              className={`card ${mobileTab !== 'chat' ? 'mobile-panel-hidden' : ''}`}
              aria-labelledby="chat-heading"
            >
              <h2 id="chat-heading">Fan Chat</h2>
              <div className="chat-list" aria-live="polite">
                {chatMessages.length === 0 ? (
                  <p style={{ color: 'var(--muted)', fontSize: '0.84rem', margin: 0 }}>
                    No messages yet. Start the cheer!
                  </p>
                ) : (
                  chatMessages.map((m) => (
                    <div key={m.id} className="chat-msg">
                      <strong style={{ color: '#7dd3fc' }}>{m.user_name}:</strong> {m.text}
                    </div>
                  ))
                )}
              </div>
              <form className="form-row" onSubmit={handleSendChat}>
                <label htmlFor="chat-input" className="sr-only">
                  Chat message
                </label>
                <input
                  id="chat-input"
                  className="input"
                  type="text"
                  maxLength={280}
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="Cheer for your team..."
                />
                <button type="submit" className="btn btn-primary" disabled={chatSending}>
                  Send
                </button>
              </form>
              {chatError && (
                <p className="error-text" role="alert">
                  {chatError}
                </p>
              )}
            </section>
          </div>
        </main>
      )}
    </div>
  );
}
