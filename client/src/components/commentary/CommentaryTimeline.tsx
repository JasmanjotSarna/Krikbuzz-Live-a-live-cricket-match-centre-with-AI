import React, { useMemo, useRef, useState } from 'react';
import { ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import type { Ball } from '../../types';
import { formatChipLabel } from '../scoreboard/ScoreboardHero';

type FilterKind = 'all' | 'boundaries' | 'wickets' | 'highlights';

export function CommentaryTimeline({ balls }: { balls: Ball[] }) {
  const [filter, setFilter] = useState<FilterKind>('all');
  const [collapsedOvers, setCollapsedOvers] = useState<Set<string>>(new Set());
  const [showJumpTop, setShowJumpTop] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const rev = [...balls].reverse();
    if (filter === 'boundaries') {
      return rev.filter((b) => b.runs_bat === 4 || b.runs_bat === 6);
    }
    if (filter === 'wickets') {
      return rev.filter((b) => b.wicket);
    }
    if (filter === 'highlights') {
      return rev.filter((b) => b.wicket || b.runs_bat >= 4 || (b.legal && b.ball_in_over === 6));
    }
    return rev;
  }, [balls, filter]);

  // Group deliveries by (innings, over)
  const grouped = useMemo(() => {
    const groups: Array<{ key: string; innings: number; over: number; balls: Ball[]; runs: number; wickets: number }> = [];
    const map = new Map<string, (typeof groups)[number]>();
    for (const b of filtered) {
      const key = `${b.innings}-${b.over}`;
      let g = map.get(key);
      if (!g) {
        g = { key, innings: b.innings, over: b.over, balls: [], runs: 0, wickets: 0 };
        map.set(key, g);
        groups.push(g);
      }
      g.balls.push(b);
      g.runs += b.runs_bat + b.extras;
      if (b.wicket) g.wickets += 1;
    }
    return groups;
  }, [filtered]);

  function handleScroll() {
    if (!listRef.current) return;
    setShowJumpTop(listRef.current.scrollTop > 160);
  }

  function jumpToLatest() {
    listRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function toggleOver(key: string) {
    setCollapsedOvers((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <section className="panel-section" aria-labelledby="comm-heading">
      <div className="section-header">
        <h2 id="comm-heading" className="section-title">
          BALL-BY-BALL COMMENTARY
        </h2>
        <div className="seg-control" role="tablist" aria-label="Commentary filter">
          {(
            [
              ['all', 'All'],
              ['boundaries', '4s & 6s'],
              ['wickets', 'Wickets'],
              ['highlights', 'Highlights'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={filter === k}
              className={`seg-btn ${filter === k ? 'is-active' : ''}`}
              onClick={() => setFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {showJumpTop && (
        <button type="button" className="jump-latest-btn" onClick={jumpToLatest}>
          <ArrowUp size={14} />
          <span>Jump to latest</span>
        </button>
      )}

      <div ref={listRef} className="comm-timeline" aria-live="polite" onScroll={handleScroll}>
        {grouped.length === 0 ? (
          <div className="empty-state">
            {balls.length === 0
              ? 'Waiting for the first delivery of this innings.'
              : 'No deliveries match this filter.'}
          </div>
        ) : (
          grouped.map((g, gIdx) => {
            const isCollapsed = collapsedOvers.has(g.key);
            return (
              <div key={g.key} className="over-group">
                {gIdx > 0 && (
                  <button
                    type="button"
                    className="over-group-header"
                    onClick={() => toggleOver(g.key)}
                    aria-expanded={!isCollapsed}
                  >
                    <span className="over-group-title">
                      {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                      <span>
                        INN {g.innings} • OVER {g.over}
                      </span>
                    </span>
                    <span className="over-group-stats">
                      {g.runs} runs • {g.wickets} wkt
                    </span>
                  </button>
                )}

                {!isCollapsed &&
                  g.balls.map((b) => {
                    const chip = formatChipLabel(b);
                    const tone = b.wicket
                      ? 'is-wicket'
                      : b.runs_bat === 6
                        ? 'is-six'
                        : b.runs_bat === 4
                          ? 'is-four'
                          : '';
                    return (
                      <article key={b.seq} className={`comm-row ${tone}`}>
                        <div className="comm-left">
                          <span className="comm-over">
                            {b.over - 1}.{b.ball_in_over}
                          </span>
                          <span className={chip.cls}>{chip.label}</span>
                        </div>
                        <div className="comm-body">
                          <div className="comm-matchup">
                            {b.bowler} to {b.batter}
                          </div>
                          <p className="comm-text">
                            {b.commentary ||
                              (b.wicket
                                ? `WICKET! ${b.player_out || b.batter} (${b.wicket_kind || 'out'})`
                                : `${b.runs_bat + b.extras} run(s)`)}
                          </p>
                        </div>
                      </article>
                    );
                  })}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
