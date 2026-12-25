import React, { useEffect, useRef, useState } from 'react';
import { Minimize2, Volume2, VolumeX } from 'lucide-react';
import type { Ball, ConnectionState, Match } from '../../types';
import type { InningsComputed } from '../../utils/cricket';
import { formatChipLabel } from '../scoreboard/ScoreboardHero';
import { DeliveryOverlay, type DeliveryEventKind } from '../animations/DeliveryOverlay';
import { KrikbuzzLogo } from '../shared/BrandMark';

interface StadiumModeProps {
  match: Match | null;
  innings1: InningsComputed;
  innings2: InningsComputed;
  latestBall: Ball | null;
  connState: ConnectionState;
  deliveryEvent: DeliveryEventKind | null;
  onExit: () => void;
}

function playOutcomeTone(ball: Ball) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (ball.wicket) {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(90, ctx.currentTime + 0.25);
    } else if (ball.runs_bat >= 4) {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
    }
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
  } catch {
    // ignore audio restriction errors
  }
}

export function StadiumMode({
  match,
  innings1,
  innings2,
  latestBall,
  connState,
  deliveryEvent,
  onExit,
}: StadiumModeProps) {
  const [soundOn, setSoundOn] = useState(false); // Disabled by default
  const lastSoundSeqRef = useRef<number>(latestBall?.seq || 0);

  useEffect(() => {
    if (!soundOn || !latestBall) return;
    if (latestBall.seq <= lastSoundSeqRef.current) return;
    lastSoundSeqRef.current = latestBall.seq;
    if (latestBall.wicket || latestBall.runs_bat >= 4) {
      playOutcomeTone(latestBall);
    }
  }, [soundOn, latestBall]);

  const currentInnings = match?.current_innings || 1;
  const active = currentInnings === 2 ? innings2 : innings1;
  const oversLimit = match?.overs_per_innings || 20;
  const ballsRemaining = Math.max(0, oversLimit * 6 - active.legalBalls);
  const target = currentInnings === 2 ? match?.target_runs ?? null : null;
  const runsNeeded = target !== null ? Math.max(0, target - active.runs) : null;

  const strikerRow = active.batters.find((b) => b.name === active.striker && !b.out);
  const nonStrikerRow = active.batters.find((b) => b.name === active.nonStriker && !b.out);
  const bowlerRow = active.bowlers.find((bw) => bw.name === active.currentBowler);

  return (
    <div className="stadium-overlay" role="dialog" aria-modal="true" aria-label="Stadium Mode">
      <header className="stadium-topbar">
        <KrikbuzzLogo />
        <div className="stadium-controls">
          <span className={`status-pill ${connState === 'live' ? 'is-live' : 'is-reconnecting'}`}>
            {connState === 'live' && <span className="pulse-dot" aria-hidden="true" />}
            {connState === 'live' ? 'LIVE' : 'SYNCING'}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSoundOn((s) => !s)}
            aria-label={soundOn ? 'Mute stadium sound effects' : 'Enable stadium sound effects'}
            title={soundOn ? 'Sound On' : 'Sound Muted'}
          >
            {soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
          </button>
          <button type="button" className="btn-outline" onClick={onExit}>
            <Minimize2 size={15} />
            <span>Exit Stadium</span>
          </button>
        </div>
      </header>

      <div className="stadium-center">
        <div className="stadium-match-title">
          {match?.team_a || 'Team A'} vs {match?.team_b || 'Team B'} • INNINGS {currentInnings}
        </div>

        <div className="stadium-score">
          {active.runs}/{active.wickets}
          <span className="stadium-overs">{active.overs} OV</span>
        </div>

        {runsNeeded !== null && (
          <div className="stadium-chase">
            Need <strong>{runsNeeded}</strong> runs from <strong>{ballsRemaining}</strong> balls (Target {target})
          </div>
        )}

        <div className="stadium-crease">
          {strikerRow && (
            <div>
              <strong>{strikerRow.name}*</strong> {strikerRow.runs} ({strikerRow.balls})
            </div>
          )}
          {nonStrikerRow && (
            <div>
              {nonStrikerRow.name} {nonStrikerRow.runs} ({nonStrikerRow.balls})
            </div>
          )}
          {bowlerRow && (
            <div className="stadium-bowler">
              Bowling: <strong>{bowlerRow.name}</strong> {bowlerRow.wickets}-{bowlerRow.runs} ({bowlerRow.overs})
            </div>
          )}
        </div>

        <div className="stadium-last-six" aria-label="Last six deliveries">
          {active.lastSixBalls.map((b) => {
            const chip = formatChipLabel(b);
            return (
              <span key={b.seq} className={chip.cls}>
                {chip.label}
              </span>
            );
          })}
        </div>

        <DeliveryOverlay event={deliveryEvent} />

        {latestBall && (
          <p className="stadium-commentary" aria-live="polite">
            {latestBall.commentary || `${latestBall.bowler} to ${latestBall.batter}`}
          </p>
        )}
      </div>
    </div>
  );
}
