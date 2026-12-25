import React, { useState } from 'react';
import { Eye, EyeOff, ArrowRight } from 'lucide-react';
import { api, setStoredAuth } from '../../api';
import type { User } from '../../types';
import { CricketBallSvg, KrikbuzzLogo } from '../shared/BrandMark';

interface AuthScreenProps {
  onAuthenticated: (token: string, user: User) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (mode === 'signup' && name.trim().length < 2) {
      setError('Please enter a display name (at least 2 characters).');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email.trim(), password)
          : await api.signup(email.trim(), password, name.trim());
      setStoredAuth(res.token, res.user);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-split">
      <section className="auth-hero" aria-label="Krikbuzz Live introduction">
        <div className="auth-pitch-lines" aria-hidden="true">
          <svg viewBox="0 0 600 600" fill="none" className="pitch-svg">
            <circle cx="300" cy="300" r="240" stroke="#29352E" strokeWidth="1.5" strokeDasharray="6 6" />
            <circle cx="300" cy="300" r="145" stroke="#29352E" strokeWidth="1" />
            <rect x="260" y="180" width="80" height="240" stroke="#29352E" strokeWidth="1.5" />
            <line x1="230" y1="210" x2="370" y2="210" stroke="#36D6A0" strokeOpacity="0.35" strokeWidth="1.5" />
            <line x1="230" y1="390" x2="370" y2="390" stroke="#36D6A0" strokeOpacity="0.35" strokeWidth="1.5" />
          </svg>
        </div>

        <div className="auth-hero-top">
          <KrikbuzzLogo />
        </div>

        <div className="auth-hero-center">
          <div className="auth-ball-stage">
            <CricketBallSvg size={112} />
          </div>
          <h1 className="auth-headline">
            EVERY BALL.
            <br />
            <span className="auth-headline-accent">EVERY ROAR.</span>
          </h1>
          <p className="auth-subcopy">
            Follow the action. Predict the next over. Experience cricket together.
          </p>
        </div>

        <div className="auth-hero-meta">
          <span>BALL-BY-BALL TELEMETRY</span>
          <span>OVER PREDICTIONS</span>
          <span>MATCH INTELLIGENCE</span>
        </div>
      </section>

      <section className="auth-form-panel" aria-label="Account access">
        <div className="auth-mobile-header">
          <KrikbuzzLogo />
          <p className="auth-mobile-tagline">EVERY BALL. EVERY ROAR.</p>
        </div>

        <div className="auth-card">
          <div className="auth-mode-switch" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`auth-tab ${mode === 'login' ? 'is-active' : ''}`}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={`auth-tab ${mode === 'signup' ? 'is-active' : ''}`}
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleSubmit} noValidate className="auth-form">
            {mode === 'signup' && (
              <div className="field-group">
                <label htmlFor="auth-name" className="field-label">
                  Display Name
                </label>
                <input
                  id="auth-name"
                  className="field-input"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Aarav"
                  autoComplete="name"
                />
              </div>
            )}

            <div className="field-group">
              <label htmlFor="auth-email" className="field-label">
                Email Address
              </label>
              <input
                id="auth-email"
                className="field-input"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="fan@krikbuzz.live"
                autoComplete="email"
              />
            </div>

            <div className="field-group">
              <label htmlFor="auth-password" className="field-label">
                Password
              </label>
              <div className="password-wrap">
                <input
                  id="auth-password"
                  className="field-input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}

            <button type="submit" className="btn-cta" disabled={loading}>
              <span>{loading ? 'Connecting...' : mode === 'login' ? 'Enter Match Centre' : 'Join as Fan'}</span>
              <ArrowRight size={16} />
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
