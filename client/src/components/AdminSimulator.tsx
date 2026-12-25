import { useState } from 'react';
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
      setStatusMsg(`Action "${action}" executed`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Simulator command failed');
    }
  }

  return (
    <section className="card" aria-labelledby="admin-sim-heading">
      <h2 id="admin-sim-heading">
        <span>Admin Simulator</span>
        <span className={`badge ${running ? 'badge-live' : 'badge-offline'}`}>
          {running ? 'Running' : 'Stopped'}
        </span>
      </h2>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
        <button type="button" className="btn btn-primary" onClick={() => void runAction('start', intervalMs)}>
          Start
        </button>
        <button type="button" className="btn btn-danger" onClick={() => void runAction('stop')}>
          Stop
        </button>
        <button type="button" className="btn" onClick={() => void runAction('ball')}>
          Bowl 1 Ball
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            const next = 1000;
            setIntervalMs(next);
            void runAction('speed', next);
          }}
        >
          1s Speed
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            const next = 2500;
            setIntervalMs(next);
            void runAction('speed', next);
          }}
        >
          2.5s Normal
        </button>
      </div>
      {statusMsg && (
        <p style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '0.5rem', marginBottom: 0 }}>
          {statusMsg}
        </p>
      )}
    </section>
  );
}
