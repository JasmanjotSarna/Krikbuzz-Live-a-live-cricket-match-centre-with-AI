import React from 'react';

export type DeliveryEventKind =
  | { kind: 'four'; batter: string }
  | { kind: 'six'; batter: string }
  | { kind: 'wicket'; batter: string; dismissal: string }
  | { kind: 'milestone'; batter: string; runs: number }
  | { kind: 'over_end'; over: number; runs: number; wickets: number }
  | { kind: 'match_end'; summary: string };

export function DeliveryOverlay({ event }: { event: DeliveryEventKind | null }) {
  if (!event) return null;

  if (event.kind === 'four') {
    return (
      <div className="delivery-banner delivery-banner-four" role="status" aria-live="polite">
        <div className="delivery-streak" aria-hidden="true" />
        <span className="delivery-tag">BOUNDARY</span>
        <span className="delivery-title">FOUR</span>
        <span className="delivery-sub">{event.batter}</span>
      </div>
    );
  }

  if (event.kind === 'six') {
    return (
      <div className="delivery-banner delivery-banner-six" role="status" aria-live="polite">
        <div className="delivery-arc" aria-hidden="true" />
        <span className="delivery-tag">MAXIMUM</span>
        <span className="delivery-title">SIX</span>
        <span className="delivery-sub">{event.batter}</span>
      </div>
    );
  }

  if (event.kind === 'wicket') {
    return (
      <div className="delivery-banner delivery-banner-wicket" role="status" aria-live="polite">
        <svg width="44" height="32" viewBox="0 0 44 32" fill="none" aria-hidden="true" className="stumps-svg">
          <line x1="12" y1="8" x2="12" y2="30" stroke="#F5F7F4" strokeWidth="2.5" />
          <line x1="22" y1="8" x2="22" y2="30" stroke="#F5F7F4" strokeWidth="2.5" />
          <line x1="32" y1="8" x2="36" y2="30" stroke="#FF515F" strokeWidth="2.5" className="stump-tilted" />
          <line x1="9" y1="5" x2="19" y2="2" stroke="#C6FF3D" strokeWidth="2.2" className="bail-fly-left" />
          <line x1="25" y1="3" x2="35" y2="1" stroke="#C6FF3D" strokeWidth="2.2" className="bail-fly-right" />
        </svg>
        <span className="delivery-tag">OUT</span>
        <span className="delivery-title">WICKET</span>
        <span className="delivery-sub">
          {event.batter} ({event.dismissal})
        </span>
      </div>
    );
  }

  if (event.kind === 'milestone') {
    return (
      <div className="delivery-banner delivery-banner-milestone" role="status" aria-live="polite">
        <span className="delivery-tag">MILESTONE</span>
        <span className="delivery-title">{event.runs >= 100 ? 'CENTURY' : 'FIFTY'}</span>
        <span className="delivery-sub">
          {event.batter} reaches {event.runs}
        </span>
      </div>
    );
  }

  if (event.kind === 'over_end') {
    return (
      <div className="delivery-banner delivery-banner-over" role="status" aria-live="polite">
        <span className="delivery-tag">END OF OVER {event.over}</span>
        <span className="delivery-title">{event.runs} RUNS</span>
        <span className="delivery-sub">{event.wickets} WKT</span>
      </div>
    );
  }

  return (
    <div className="delivery-banner delivery-banner-milestone" role="status" aria-live="polite">
      <span className="delivery-tag">MATCH COMPLETE</span>
      <span className="delivery-sub">{event.summary}</span>
    </div>
  );
}
