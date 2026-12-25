import React from 'react';

export function KrikbuzzLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="kb-logo" aria-label="Krikbuzz Live">
      <svg
        width="30"
        height="30"
        viewBox="0 0 128 128"
        fill="none"
        aria-hidden="true"
        className="kb-logo-mark"
      >
        <rect width="128" height="128" rx="22" fill="#101714" stroke="#29352E" strokeWidth="4" />
        <path d="M32 26V102H46V70L76 102H96L60 63L94 26H74L46 57V26H32Z" fill="#F5F7F4" />
        <path d="M58 63L92 26H104L68 65L58 63Z" fill="#C6FF3D" />
        <circle cx="96" cy="92" r="10" fill="#36D6A0" />
      </svg>
      {!compact && (
        <span className="kb-wordmark">
          KRIKBUZZ <span className="kb-wordmark-accent">LIVE</span>
        </span>
      )}
    </div>
  );
}

export function TeamCrest({
  initials,
  variant = 'a',
}: {
  initials: string;
  variant?: 'a' | 'b';
}) {
  const accent = variant === 'a' ? '#C6FF3D' : '#36D6A0';
  return (
    <svg width="32" height="36" viewBox="0 0 32 36" fill="none" aria-hidden="true" className="team-crest">
      <path
        d="M16 2L29 7V17C29 25.5 23.4 31.8 16 34C8.6 31.8 3 25.5 3 17V7L16 2Z"
        fill="#151D19"
        stroke={accent}
        strokeWidth="2"
      />
      <text
        x="16"
        y="21"
        textAnchor="middle"
        fill="#F5F7F4"
        fontFamily="Barlow Condensed, sans-serif"
        fontWeight="800"
        fontSize="12"
        letterSpacing="0.5"
      >
        {initials}
      </text>
    </svg>
  );
}

export function CricketBallSvg({ size = 120 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      aria-hidden="true"
      className="cricket-ball-svg"
    >
      <defs>
        <radialGradient id="leatherGrad" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#D63B48" />
          <stop offset="55%" stopColor="#9B1B26" />
          <stop offset="100%" stopColor="#4A0910" />
        </radialGradient>
      </defs>
      <circle cx="60" cy="60" r="54" fill="url(#leatherGrad)" stroke="#FF515F" strokeOpacity="0.35" strokeWidth="1.5" />
      <path
        d="M28 24 C54 48, 54 72, 28 96"
        stroke="#F5F7F4"
        strokeWidth="2.2"
        strokeDasharray="4 4"
        strokeLinecap="round"
      />
      <path
        d="M35 20 C61 46, 61 74, 35 100"
        stroke="#F5F7F4"
        strokeWidth="2.2"
        strokeDasharray="4 4"
        strokeLinecap="round"
      />
      <ellipse cx="42" cy="36" rx="14" ry="7" transform="rotate(-30 42 36)" fill="#FFFFFF" fillOpacity="0.14" />
    </svg>
  );
}
