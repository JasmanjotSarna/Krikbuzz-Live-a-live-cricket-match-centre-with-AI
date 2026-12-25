import React, { useState } from 'react';
import { Lock, CheckCircle2, Trophy } from 'lucide-react';
import { api } from '../../api';
import type { Bucket, LeaderboardEntry } from '../../types';

interface PredictionPanelProps {
  matchId: string;
  currentInnings: number;
  nextPredictOver: number;
  oversLimit: number;
  isLocked: boolean;
  predictedOvers: Record<string, Bucket>;
  onPredicted: (key: string, bucket: Bucket) => void;
  leaderboard: LeaderboardEntry[];
  currentUserId: string;
}

export function PredictionPanel({
  matchId,
  currentInnings,
  nextPredictOver,
  oversLimit,
  isLocked,
  predictedOvers,
  onPredicted,
  leaderboard,
  currentUserId,
}: PredictionPanelProps) {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const predictKey = `${currentInnings}:${nextPredictOver}`;
  const chosenBucket = predictedOvers[predictKey];
  const overOutOfRange = nextPredictOver > oversLimit;

  async function handlePick(bucket: Bucket) {
    setErrorMsg(null);
    setStatusMsg(null);
    setSubmitting(true);
    try {
      await api.predict(matchId, currentInnings, nextPredictOver, bucket);
      onPredicted(predictKey, bucket);
      setStatusMsg(`Locked "${bucket}" for Over ${nextPredictOver}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Prediction failed');
    } finally {
      setSubmitting(false);
    }
  }

  const myRankIdx = leaderboard.findIndex((e) => e.user_id === currentUserId);
  const myEntry = myRankIdx >= 0 ? leaderboard[myRankIdx] : null;

  return (
    <div className="predict-stack">
      <section className="side-module" aria-labelledby="predict-heading">
        <div className="side-module-head">
          <h2 id="predict-heading" className="section-title">
            {overOutOfRange ? 'INNINGS COMPLETE' : `HOW MANY RUNS IN OVER ${nextPredictOver}?`}
          </h2>
          <span className="format-pill">INN {currentInnings}</span>
        </div>

        <p className="predict-rules">
          Exact bucket = <strong>10 pts</strong> · Adjacent = <strong>3 pts</strong>. Locks on 1st ball.
        </p>

        <div className="bucket-selector">
          {(['0-5', '6-10', '11+'] as Bucket[]).map((bucket) => {
            const isChosen = chosenBucket === bucket;
            return (
              <button
                key={bucket}
                type="button"
                className={`bucket-btn ${isChosen ? 'is-selected' : ''}`}
                disabled={isLocked || overOutOfRange || Boolean(chosenBucket) || submitting}
                onClick={() => void handlePick(bucket)}
              >
                <span className="bucket-range">{bucket}</span>
                <span className="bucket-sub">runs</span>
              </button>
            );
          })}
        </div>

        {chosenBucket && (
          <div className="predict-state is-confirmed">
            <CheckCircle2 size={15} />
            <span>{statusMsg || `Picked "${chosenBucket}" for Over ${nextPredictOver}`}</span>
          </div>
        )}

        {isLocked && !chosenBucket && !overOutOfRange && (
          <div className="predict-state is-locked">
            <Lock size={15} />
            <span>Over {nextPredictOver} is locked</span>
          </div>
        )}

        {errorMsg && (
          <p className="form-error" role="alert">
            {errorMsg}
          </p>
        )}
      </section>

      <section className="side-module" aria-labelledby="lb-heading">
        <div className="side-module-head">
          <h2 id="lb-heading" className="section-title">
            <Trophy size={15} style={{ marginRight: '0.35rem', color: '#C6FF3D' }} />
            LEADERBOARD
          </h2>
          {myEntry && (
            <span className="grounding-tag">
              YOU #{myRankIdx + 1} • {myEntry.total_points} PTS
            </span>
          )}
        </div>

        {leaderboard.length === 0 ? (
          <div className="empty-state">Predictions will be scored once the current over finishes.</div>
        ) : (
          <div className="lb-list">
            {leaderboard.slice(0, 10).map((entry, idx) => {
              const isMe = entry.user_id === currentUserId;
              return (
                <div
                  key={entry.user_id}
                  className={`lb-row ${idx < 3 ? `is-top-${idx + 1}` : ''} ${isMe ? 'is-me' : ''}`}
                >
                  <span className="lb-rank">#{idx + 1}</span>
                  <span className="lb-name">
                    {entry.name}
                    {isMe && <span className="lb-you">YOU</span>}
                  </span>
                  <span className="lb-picks">{entry.predictions_count} picks</span>
                  <span className="lb-pts">{entry.total_points}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
