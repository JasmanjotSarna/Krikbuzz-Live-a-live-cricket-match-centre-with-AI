import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BellOff,
  ClipboardList,
  LogOut,
  Maximize2,
  MessageSquare,
  Target,
} from 'lucide-react';
import {
  api,
  clearStoredAuth,
  getStoredAuth,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
} from './api';
import { computeInningsDetail } from './utils/cricket';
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
import { AuthScreen } from './components/authentication/AuthScreen';
import { KrikbuzzLogo } from './components/shared/BrandMark';
import { ScoreboardHero } from './components/scoreboard/ScoreboardHero';
import { LiveScorecard } from './components/scorecard/LiveScorecard';
import { CommentaryTimeline } from './components/commentary/CommentaryTimeline';
import { MatchAnalytics } from './components/analytics/MatchAnalytics';
import { KrikIntelligence } from './components/intelligence/KrikIntelligence';
import { PredictionPanel } from './components/predictions/PredictionPanel';
import { FanChat } from './components/chat/FanChat';
import { AdminSimulator } from './components/AdminSimulator';
import { StadiumMode } from './components/layout/StadiumMode';
import type { DeliveryEventKind } from './components/animations/DeliveryOverlay';

type PrimaryTab = 'overview' | 'scorecard' | 'commentary' | 'analytics' | 'predictions';
type RailTab = 'intelligence' | 'chat' | 'leaderboard';
type MobileTab = 'live' | 'scorecard' | 'analytics' | 'predict' | 'social';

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

  // Navigation & Stadium Mode
  const [primaryTab, setPrimaryTab] = useState<PrimaryTab>('overview');
  const [railTab, setRailTab] = useState<RailTab>('intelligence');
  const [mobileTab, setMobileTab] = useState<MobileTab>('live');
  const [stadiumMode, setStadiumMode] = useState(false);

  // Predictions state
  const [lockedOvers, setLockedOvers] = useState<Set<string>>(new Set());
  const [predictedOvers, setPredictedOvers] = useState<Record<string, Bucket>>({});

  // Push notifications
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  // Live delivery animation event
  const [deliveryEvent, setDeliveryEvent] = useState<DeliveryEventKind | null>(null);
  const eventTimerRef = useRef<number | null>(null);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const initialLoadedRef = useRef<boolean>(false);

  const matchId = 'demo';

  const triggerEvent = useCallback((evt: DeliveryEventKind, durationMs = 1300) => {
    if (eventTimerRef.current) clearTimeout(eventTimerRef.current);
    setDeliveryEvent(evt);
    eventTimerRef.current = window.setTimeout(() => {
      setDeliveryEvent(null);
    }, durationMs);
  }, []);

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
      initialLoadedRef.current = true;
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
    let replayGraceUntil = 0;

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
        replayGraceUntil = Date.now() + 800; // Never replay animations on initial connect/reconnect
        setConnState('live');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'ball') {
            const ball = msg as Ball;
            if (ball.seq <= lastSeqRef.current) return;
            lastSeqRef.current = ball.seq;

            const isLiveNow = initialLoadedRef.current && Date.now() > replayGraceUntil;

            setBalls((prev) => {
              if (prev.some((b) => b.seq === ball.seq)) return prev;
              const next = [...prev, ball];

              if (isLiveNow) {
                if (ball.wicket) {
                  triggerEvent({
                    kind: 'wicket',
                    batter: ball.player_out || ball.batter,
                    dismissal: ball.wicket_kind || 'out',
                  });
                } else if (ball.runs_bat === 6) {
                  triggerEvent({ kind: 'six', batter: ball.batter });
                } else if (ball.runs_bat === 4) {
                  triggerEvent({ kind: 'four', batter: ball.batter });
                } else {
                  // Check batter 50/100 milestone
                  const batterBalls = next.filter(
                    (b) => b.generation === ball.generation && b.innings === ball.innings && b.batter === ball.batter
                  );
                  const prevRuns = batterBalls.slice(0, -1).reduce((s, b) => s + b.runs_bat, 0);
                  const newRuns = prevRuns + ball.runs_bat;
                  if ((prevRuns < 50 && newRuns >= 50) || (prevRuns < 100 && newRuns >= 100)) {
                    triggerEvent({ kind: 'milestone', batter: ball.batter, runs: newRuns }, 1400);
                  } else if (ball.legal && ball.ball_in_over === 6) {
                    const overBalls = next.filter(
                      (b) => b.generation === ball.generation && b.innings === ball.innings && b.over === ball.over
                    );
                    const ovRuns = overBalls.reduce((s, b) => s + b.runs_bat + b.extras, 0);
                    const ovWkts = overBalls.filter((b) => b.wicket).length;
                    triggerEvent({ kind: 'over_end', over: ball.over, runs: ovRuns, wickets: ovWkts }, 1100);
                  }
                }
              }

              setMatch((currMatch) => {
                if (currMatch) {
                  saveOfflineSnapshot({ match: currMatch, balls: next });
                }
                return currMatch;
              });
              return next;
            });

            setMatch((m) =>
              m ? { ...m, current_innings: ball.innings, generation: ball.generation } : m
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
            if (Date.now() > replayGraceUntil) {
              triggerEvent({ kind: 'match_end', summary: (msg.summary as InningsSummary).summary }, 1500);
            }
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

    const handleOnline = () => connect();
    const handleOffline = () => setConnState('offline');
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (eventTimerRef.current) clearTimeout(eventTimerRef.current);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      wsRef.current?.close();
    };
  }, [token, triggerEvent]);

  const currentGeneration = match?.generation || 1;
  const genBalls = useMemo(
    () => balls.filter((b) => b.generation === currentGeneration),
    [balls, currentGeneration]
  );

  const innings1 = useMemo(() => computeInningsDetail(genBalls, 1), [genBalls]);
  const innings2 = useMemo(() => computeInningsDetail(genBalls, 2), [genBalls]);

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

  const currentInnings = match?.current_innings || 1;
  const activeInnings = currentInnings === 2 ? innings2 : innings1;
  const oversLimit = match?.overs_per_innings || 20;
  const nextPredictOver =
    activeInnings.legalBalls % 6 === 0 && activeInnings.legalBalls > 0
      ? activeInnings.currentOverNumber + 1
      : activeInnings.currentOverNumber +
        (genBalls.some((b) => b.innings === currentInnings && b.over === activeInnings.currentOverNumber)
          ? 1
          : 0);

  const predictKey = `${currentInnings}:${nextPredictOver}`;
  const isPredictLocked =
    lockedOvers.has(predictKey) ||
    genBalls.some((b) => b.innings === currentInnings && b.over === nextPredictOver) ||
    nextPredictOver > oversLimit;

  const latestBall = genBalls.length > 0 ? genBalls[genBalls.length - 1] : null;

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
      setPushMsg('Wicket alerts enabled.');
    } catch (err) {
      setPushMsg(err instanceof Error ? err.message : 'Could not subscribe');
    }
  }

  return (
    <div className="match-shell">
      {stadiumMode && (
        <StadiumMode
          match={match}
          innings1={innings1}
          innings2={innings2}
          latestBall={latestBall}
          connState={connState}
          deliveryEvent={deliveryEvent}
          onExit={() => setStadiumMode(false)}
        />
      )}

      <header className="top-nav">
        <div className="top-nav-inner">
          <KrikbuzzLogo />
          <div className="top-nav-actions">
            <button
              type="button"
              className="btn-outline"
              onClick={() => setStadiumMode(true)}
              aria-label="Enter Stadium Mode"
              title="Stadium Mode"
            >
              <Maximize2 size={15} />
              <span className="user-chip" style={{ padding: 0, color: 'inherit' }}>
                Stadium
              </span>
            </button>

            <button
              type="button"
              className={`icon-btn ${pushEnabled ? 'is-active' : ''}`}
              onClick={() => void handleEnablePush()}
              aria-label={pushEnabled ? 'Wicket alerts enabled' : 'Enable wicket alerts'}
              title={pushEnabled ? 'Wicket alerts enabled' : 'Enable wicket alerts'}
            >
              {pushEnabled ? <Bell size={16} /> : <BellOff size={16} />}
            </button>

            <span className="user-chip">{user.name}</span>

            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                clearStoredAuth();
                setToken(null);
                setUser(null);
              }}
              aria-label="Log out"
              title="Log out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile sticky compact score */}
      {match && !loading && (
        <div className="sticky-score-bar" aria-hidden="true">
          <span>
            {currentInnings === 1 ? match.team_a : match.team_b}:{' '}
            <strong>
              {activeInnings.runs}/{activeInnings.wickets}
            </strong>{' '}
            ({activeInnings.overs})
          </span>
          <span>CRR {activeInnings.runRate.toFixed(2)}</span>
        </div>
      )}

      {connState === 'offline' && (
        <div className="offline-strip" role="status">
          Offline mode: showing your last cached scorecard. Live updates will resume automatically on reconnect.
        </div>
      )}

      {pushMsg && (
        <div className="offline-strip" role="status" style={{ borderColor: '#36D6A0', color: '#36D6A0' }}>
          {pushMsg}
        </div>
      )}

      <main className="centre-container">
        {loading ? (
          <div className="panel-section" aria-busy="true">
            <div className="skeleton-line" style={{ width: '45%', height: '1.4rem' }} />
            <div className="skeleton-line" style={{ width: '30%', height: '2.8rem' }} />
            <div className="skeleton-line" style={{ width: '100%', height: '4rem' }} />
          </div>
        ) : loadError ? (
          <div className="panel-section" role="alert">
            <p className="form-error">{loadError}</p>
            <button type="button" className="btn-accent" onClick={() => void loadInitialData()}>
              Retry Connection
            </button>
          </div>
        ) : (
          <>
            <ScoreboardHero
              match={match}
              innings1={innings1}
              innings2={innings2}
              connState={connState}
              deliveryEvent={deliveryEvent}
              summaries={summaries}
            />

            {/* Desktop primary navigation */}
            <nav className="primary-nav-bar" role="tablist" aria-label="Primary match views">
              {(
                [
                  ['overview', 'Overview'],
                  ['scorecard', 'Scorecard'],
                  ['commentary', 'Commentary'],
                  ['analytics', 'Analytics'],
                  ['predictions', 'Predictions'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={primaryTab === k}
                  className={`nav-pill ${primaryTab === k ? 'is-active' : ''}`}
                  onClick={() => setPrimaryTab(k)}
                >
                  {label}
                </button>
              ))}
            </nav>

            <div className="match-workspace">
              {/* Left / Main Stage */}
              <div className="main-stage">
                {/* Desktop & Mobile views */}
                <div className={mobileTab !== 'live' && primaryTab === 'overview' ? '' : ''}>
                  {/* On desktop, switch by primaryTab; on mobile, switch by mobileTab */}
                  <div className="desktop-only-view">
                    {(primaryTab === 'overview' || primaryTab === 'commentary') && (
                      <CommentaryTimeline balls={genBalls} />
                    )}
                    {primaryTab === 'scorecard' && (
                      <LiveScorecard match={match} innings1={innings1} innings2={innings2} />
                    )}
                    {primaryTab === 'analytics' && (
                      <MatchAnalytics match={match} innings1={innings1} innings2={innings2} />
                    )}
                    {primaryTab === 'predictions' && (
                      <PredictionPanel
                        matchId={matchId}
                        currentInnings={currentInnings}
                        nextPredictOver={nextPredictOver}
                        oversLimit={oversLimit}
                        isLocked={isPredictLocked}
                        predictedOvers={predictedOvers}
                        onPredicted={(k, b) => setPredictedOvers((p) => ({ ...p, [k]: b }))}
                        leaderboard={leaderboard}
                        currentUserId={user.id}
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* Contextual Right Rail (Desktop) + Mobile Tab Panels */}
              <aside className="context-rail" aria-label="Interactive match tools">
                {user.role === 'admin' && (
                  <AdminSimulator
                    matchId={matchId}
                    initialRunning={simInfo.running}
                    initialIntervalMs={simInfo.intervalMs}
                  />
                )}

                <div className="rail-tabs" role="tablist" aria-label="Contextual panel">
                  {(
                    [
                      ['intelligence', 'Intelligence'],
                      ['chat', 'Fan Chat'],
                      ['leaderboard', 'Standings'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={railTab === k}
                      className={`rail-tab ${railTab === k ? 'is-active' : ''}`}
                      onClick={() => setRailTab(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {railTab === 'intelligence' && (
                  <KrikIntelligence
                    matchId={matchId}
                    match={match}
                    innings1={innings1}
                    innings2={innings2}
                  />
                )}

                {railTab === 'chat' && (
                  <FanChat matchId={matchId} messages={chatMessages} currentUserId={user.id} />
                )}

                {railTab === 'leaderboard' && (
                  <PredictionPanel
                    matchId={matchId}
                    currentInnings={currentInnings}
                    nextPredictOver={nextPredictOver}
                    oversLimit={oversLimit}
                    isLocked={isPredictLocked}
                    predictedOvers={predictedOvers}
                    onPredicted={(k, b) => setPredictedOvers((p) => ({ ...p, [k]: b }))}
                    leaderboard={leaderboard}
                    currentUserId={user.id}
                  />
                )}
              </aside>
            </div>
          </>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        <button
          type="button"
          className={`bottom-nav-btn ${mobileTab === 'live' ? 'is-active' : ''}`}
          onClick={() => {
            setMobileTab('live');
            setPrimaryTab('commentary');
          }}
        >
          <Activity size={18} />
          <span>Live</span>
        </button>
        <button
          type="button"
          className={`bottom-nav-btn ${mobileTab === 'scorecard' ? 'is-active' : ''}`}
          onClick={() => {
            setMobileTab('scorecard');
            setPrimaryTab('scorecard');
          }}
        >
          <ClipboardList size={18} />
          <span>Scorecard</span>
        </button>
        <button
          type="button"
          className={`bottom-nav-btn ${mobileTab === 'analytics' ? 'is-active' : ''}`}
          onClick={() => {
            setMobileTab('analytics');
            setPrimaryTab('analytics');
          }}
        >
          <BarChart3 size={18} />
          <span>Analytics</span>
        </button>
        <button
          type="button"
          className={`bottom-nav-btn ${mobileTab === 'predict' ? 'is-active' : ''}`}
          onClick={() => {
            setMobileTab('predict');
            setPrimaryTab('predictions');
            setRailTab('leaderboard');
          }}
        >
          <Target size={18} />
          <span>Predict</span>
        </button>
        <button
          type="button"
          className={`bottom-nav-btn ${mobileTab === 'social' ? 'is-active' : ''}`}
          onClick={() => {
            setMobileTab('social');
            setRailTab((prev) => (prev === 'chat' ? 'intelligence' : 'chat'));
          }}
        >
          <MessageSquare size={18} />
          <span>Chat & AI</span>
        </button>
      </nav>
    </div>
  );
}
