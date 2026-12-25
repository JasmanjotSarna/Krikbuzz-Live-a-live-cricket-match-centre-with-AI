import React from 'react';
import type { Ball, ConnectionState, InningsSummary, Match } from '../../types';
import { getTeamInitials, type InningsComputed } from '../../utils/cricket';
import { TeamCrest } from '../shared/BrandMark';
import { DeliveryOverlay, type DeliveryEventKind } from '../animations/DeliveryOverlay';

interface ScoreboardHeroProps {
  match: Match | null;
  innings1: InningsComputed;
  innings2: InningsComputed;
  connState: ConnectionState;
  deliveryEvent: DeliveryEventKind | null;
  summaries: InningsSummary[];
}

export function formatChipLabel(b: Ball): { label: string; cls: string } {
  if (b.wicket) return { label: 'W', cls: 'ball-chip is-wicket' };
  if (b.extra_type === 'wide') return { label: `${b.extras}Wd`, cls: 'ball-chip is-extra' };
  if (b.extra_type === 'no-ball') return { label: `${b.runs_bat + b.extras}Nb`, cls: 'ball-chip is-extra' };
  if (b.runs_bat === 4) return { label: '4', cls: 'ball-chip is-four' };
  if (b.runs_bat === 6) return { label: '6', cls: 'ball-chip is-six' };
  if (b.runs_bat === 0 && b.extras === 0) return { label: '•', cls: 'ball-chip is-dot' };
  return { label: String(b.runs_bat + b.extras), cls: 'ball-chip' };
}

export function ScoreboardHero({
  match,
  innings1,
  innings2,
  connState,
  deliveryEvent,
  summaries,
}: ScoreboardHeroProps) {
  const currentInnings = match?.current_innings || 1;
  const active = currentInnings === 2 ? innings2 : innings1;
  const oversLimit = match?.overs_per_innings || 20;
  const ballsRemaining = Math.max(0, oversLimit * 6 - active.legalBalls);
  const target = currentInnings === 2 ? match?.target_runs ?? null : null;
  const runsNeeded = target !== null ? Math.max(0, target - active.runs) : null;
  const rrr =
    runsNeeded !== null && ballsRemaining > 0
      ? Number((runsNeeded / (ballsRemaining / 6)).toFixed(2))
      : null;
  const chasePct = target ? Math.min(100, Math.round((active.runs / target) * 100)) : null;

  const teamA = match?.team_a || 'Mumbai Mavericks';
  const teamB = match?.team_b || 'Bengaluru Blasters';
  const battingTeam = currentInnings === 1 ? teamA : teamB;

  const matchResult =
    currentInnings === 2 && target !== null
      ? active.runs >= target
        ? `${teamB} won by ${10 - active.wickets} wickets`
        : active.wickets >= 10 || active.legalBalls >= oversLimit * 6
          ? active.runs === target - 1
            ? 'Match Tied'
            : `${teamA} won by ${target - 1 - active.runs} runs`
          : null
      : null;

  const strikerRow = active.batters.find((b) => b.name === active.striker && !b.out);
  const nonStrikerRow = active.batters.find((b) => b.name === active.nonStriker && !b.out);
  const bowlerRow = active.bowlers.find((bw) => bw.name === active.currentBowler);

  return (
    <section className="broadcast-hero" aria-labelledby="scoreboard-heading" aria-live="polite">
      <div className="hero-top-row">
        <div className="hero-teams" id="scoreboard-heading">
          <div className={`hero-team ${currentInnings === 1 ? 'is-batting' : ''}`}>
            <TeamCrest initials={getTeamInitials(teamA)} variant="a" />
            <span>{teamA}</span>
          </div>
          <span className="hero-vs">VS</span>
          <div className={`hero-team ${currentInnings === 2 ? 'is-batting' : ''}`}>
            <TeamCrest initials={getTeamInitials(teamB)} variant="b" />
            <span>{teamB}</span>
          </div>
        </div>

        <div className="hero-meta-badges">
          <span className="format-pill">T{oversLimit} • INN {currentInnings}</span>
          <span
            className={`status-pill ${
              connState === 'live'
                ? 'is-live'
                : connState === 'reconnecting'
                  ? 'is-reconnecting'
                  : 'is-offline'
            }`}
          >
            {connState === 'live' && <span className="pulse-dot" aria-hidden="true" />}
            {connState === 'live' ? 'LIVE' : connState === 'reconnecting' ? 'SYNCING' : 'OFFLINE'}
          </span>
        </div>
      </div>

      <div className="hero-score-stage">
        <div className="hero-score-main">
          <div className="hero-batting-label">{battingTeam.toUpperCase()}</div>
          <div className="hero-score-digits">
            <span key={`${active.runs}-${active.wickets}`} className="score-pop">
              {active.runs}/{active.wickets}
            </span>
          </div>
          <div className="hero-overs-label">{active.overs} OVERS</div>
        </div>

        <div className="hero-telemetry-grid">
          <div className="telemetry-cell">
            <span className="telemetry-k">CRR</span>
            <span className="telemetry-v">{active.runRate.toFixed(2)}</span>
          </div>
          {target !== null && (
            <div className="telemetry-cell">
              <span className="telemetry-k">TARGET</span>
              <span className="telemetry-v">{target}</span>
            </div>
          )}
          {rrr !== null && (
            <div className="telemetry-cell">
              <span className="telemetry-k">RRR</span>
              <span className="telemetry-v is-accent">{rrr.toFixed(2)}</span>
            </div>
          )}
          {active.currentPartnership && (
            <div className="telemetry-cell">
              <span className="telemetry-k">PARTNERSHIP</span>
              <span className="telemetry-v">
                {active.currentPartnership.runs} ({active.currentPartnership.balls})
              </span>
            </div>
          )}
        </div>
      </div>

      {matchResult ? (
        <div className="match-result-bar">{matchResult}</div>
      ) : runsNeeded !== null && chasePct !== null ? (
        <div className="chase-strip">
          <div className="chase-strip-text">
            <span>
              <strong>{teamB}</strong> need <strong>{runsNeeded}</strong> runs from{' '}
              <strong>{ballsRemaining}</strong> balls
            </span>
            <span className="chase-pct">{chasePct}%</span>
          </div>
          <div className="chase-track">
            <div className="chase-fill" style={{ width: `${chasePct}%` }} />
          </div>
        </div>
      ) : null}

      {/* On-crease summary + This Over */}
      <div className="hero-bottom-strip">
        <div className="crease-summary">
          {strikerRow && (
            <span className="crease-player is-striker">
              <span className="striker-dot" aria-hidden="true" />
              <strong>{strikerRow.name}</strong> {strikerRow.runs}* ({strikerRow.balls})
            </span>
          )}
          {nonStrikerRow && (
            <span className="crease-player">
              {nonStrikerRow.name} {nonStrikerRow.runs} ({nonStrikerRow.balls})
            </span>
          )}
          {bowlerRow && (
            <span className="crease-bowler">
              {bowlerRow.name} {bowlerRow.wickets}-{bowlerRow.runs} ({bowlerRow.overs})
            </span>
          )}
        </div>

        <div className="this-over-row">
          <span className="this-over-label">OVER {active.currentOverNumber}</span>
          <div className="over-chips-row" aria-label="Current over deliveries">
            {active.currentOverBalls.length === 0 ? (
              <span className="over-wait">Ready</span>
            ) : (
              active.currentOverBalls.map((b) => {
                const chip = formatChipLabel(b);
                return (
                  <span key={b.seq} className={chip.cls}>
                    {chip.label}
                  </span>
                );
              })
            )}
          </div>
        </div>
      </div>

      <DeliveryOverlay event={deliveryEvent} />

      {summaries.length > 0 && (
        <div className="innings-summary-strip">
          {summaries.map((s) => (
            <div key={s.innings} className="summary-pill-block">
              <div className="summary-pill-title">INNINGS {s.innings} HIGHLIGHTS</div>
              <p className="summary-pill-text">{s.summary}</p>
              <ul className="summary-highlights">
                {s.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
