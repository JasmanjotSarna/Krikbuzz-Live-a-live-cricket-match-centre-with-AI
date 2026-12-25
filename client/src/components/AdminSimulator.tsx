import React, { useState } from 'react';
import { Play, Square, Zap } from 'lucide-react';
import { api } from '../api';

interface AdminSimulatorProps {
  matchId: string;
  initialRunning: boolean;
  initialIntervalMs: number;
}

export function AdminSimulator({
  matchId,
  initialRunning,
  initialIntervalMs,
}: AdminSimulatorProps) {
  const [running, setRunning] = useState(initialRunning);
  const [intervalMs, setIntervalMs] = useState(initialIntervalMs);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function runAction(action: 'start' | 'stop' | 'speed' | 'ball', ms?: number) {
    setStatusMsg(null);
    try {
      await api.simulate(matchId, { action, intervalMs: ms });
      if (action === 'start') setRunning(true);
      if (action === 'stop') setRunning(false);
      setStatusMsg(`Simulator "${action}" executed`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Simulator command failed');
    }
  }

  return (
    <section className="side-module admin-module" aria-labelledby="admin-sim-heading">
      <div className="side-module-head">
        <h2 id="admin-sim-heading" className="section-title">
          ADMIN SIMULATOR
        </h2>
        <span className={`status-pill ${running ? 'is-live' : 'is-offline'}`}>
          {running ? 'ACTIVE' : 'STOPPED'}
        </span>
      </div>

      <div className="admin-btn-grid">
        <button type="button" className="btn-accent" onClick={() => void runAction('start', intervalMs)}>
          <Play size={14} />
          <span>Start</span>
        </button>
        <button type="button" className="btn-danger-outline" onClick={() => void runAction('stop')}>
          <Square size={14} />
          <span>Stop</span>
        </button>
        <button type="button" className="btn-outline" onClick={() => void runAction('ball')}>
          <Zap size={14} />
          <span>+1 Ball</span>
        </button>
        <button
          type="button"
          className="btn-outline"
          onClick={() => {
            setIntervalMs(1000);
            void runAction('speed', 1000);
          }}
        >
          1s Pace
        </button>
        <button
          type="button"
          className="btn-outline"
          onClick={() => {
            setIntervalMs(2500);
            void runAction('speed', 2500);
          }}
        >
          2.5s Pace
        </button>
      </div>

      {statusMsg && <p className="admin-status">{statusMsg}</p>}
    </section>
  );
}
