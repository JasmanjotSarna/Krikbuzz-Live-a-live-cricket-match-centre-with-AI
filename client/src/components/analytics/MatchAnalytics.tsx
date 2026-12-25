import React, { useMemo, useState } from 'react';
import type { Match } from '../../types';
import type { InningsComputed } from '../../utils/cricket';

type ChartTab = 'runs' | 'manhattan' | 'worm' | 'momentum' | 'partnerships' | 'distribution';

interface MatchAnalyticsProps {
  match: Match | null;
  innings1: InningsComputed;
  innings2: InningsComputed;
}

export function MatchAnalytics({ match, innings1, innings2 }: MatchAnalyticsProps) {
  const [tab, setTab] = useState<ChartTab>('runs');
  const [hoveredOver, setHoveredOver] = useState<number | null>(null);

  const currentInnings = match?.current_innings === 2 ? innings2 : innings1;
  const oversLimit = match?.overs_per_innings || 20;
  const hasInn2 = innings2.overSummaries.length > 0;

  const momentumData = useMemo(() => {
    const overs = currentInnings.overSummaries;
    return overs.map((ov, idx) => {
      const windowSlice = overs.slice(Math.max(0, idx - 2), idx + 1);
      const rollingRR =
        windowSlice.reduce((s, o) => s + o.runs, 0) / windowSlice.length;
      return {
        over: ov.over,
        rollingRR: Number(rollingRR.toFixed(2)),
        runs: ov.runs,
        wickets: ov.wickets,
        boundaries: ov.fours + ov.sixes,
      };
    });
  }, [currentInnings]);

  const maxOverRuns = Math.max(
    12,
    ...innings1.overSummaries.map((o) => o.runs),
    ...innings2.overSummaries.map((o) => o.runs)
  );

  const maxCumRuns = Math.max(
    40,
    match?.target_runs || 0,
    innings1.runs,
    innings2.runs
  );

  const selectedOverObj =
    hoveredOver !== null
      ? currentInnings.overSummaries.find((o) => o.over === hoveredOver)
      : currentInnings.overSummaries[currentInnings.overSummaries.length - 1];

  return (
    <section className="panel-section" aria-labelledby="analytics-heading">
      <div className="section-header">
        <h2 id="analytics-heading" className="section-title">
          MATCH ANALYTICS
        </h2>
        <div className="seg-control" role="tablist" aria-label="Analytics chart selector">
          {(
            [
              ['runs', 'Runs/Over'],
              ['manhattan', 'Manhattan'],
              ['worm', 'Worm'],
              ['momentum', 'Momentum'],
              ['partnerships', 'Partnerships'],
              ['distribution', 'Scoring'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              className={`seg-btn ${tab === k ? 'is-active' : ''}`}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {currentInnings.overSummaries.length === 0 ? (
        <div className="empty-state">Analytics will appear as soon as the first over begins.</div>
      ) : (
        <div className="analytics-stage">
          {tab === 'runs' && (
            <div>
              <p className="chart-question">
                How many runs came in each over of Innings {currentInnings.innings}?
              </p>
              <div className="svg-chart-wrap">
                <svg viewBox="0 0 600 190" className="analytics-svg" role="img" aria-label="Runs per over bar chart">
                  {[0.25, 0.5, 0.75, 1].map((frac) => (
                    <line
                      key={frac}
                      x1="28"
                      y1={160 - frac * 136}
                      x2="590"
                      y2={160 - frac * 136}
                      stroke="#29352E"
                      strokeDasharray="3 3"
                    />
                  ))}
                  {currentInnings.overSummaries.map((ov) => {
                    const barW = Math.min(22, Math.floor(540 / Math.max(10, currentInnings.overSummaries.length)) - 4);
                    const x = 32 + (ov.over - 1) * (barW + 4);
                    const h = Math.max(3, (ov.runs / maxOverRuns) * 136);
                    const isCurrent = ov.over === currentInnings.currentOverNumber;
                    return (
                      <g
                        key={ov.over}
                        onMouseEnter={() => setHoveredOver(ov.over)}
                        onClick={() => setHoveredOver(ov.over)}
                        style={{ cursor: 'pointer' }}
                      >
                        <rect
                          x={x}
                          y={160 - h}
                          width={barW}
                          height={h}
                          rx="3"
                          fill={isCurrent ? '#C6FF3D' : ov.wickets > 0 ? '#FF515F' : '#36D6A0'}
                          fillOpacity={hoveredOver === ov.over || isCurrent ? 1 : 0.78}
                        />
                        {ov.wickets > 0 && (
                          <circle cx={x + barW / 2} cy={160 - h - 7} r="4" fill="#FF515F" />
                        )}
                        <text
                          x={x + barW / 2}
                          y="176"
                          textAnchor="middle"
                          fill="#9CAFA5"
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {ov.over}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
              {selectedOverObj && (
                <div className="chart-readout">
                  <span>
                    <strong>Over {selectedOverObj.over}:</strong> {selectedOverObj.runs} runs,{' '}
                    {selectedOverObj.wickets} wkt ({selectedOverObj.fours}×4, {selectedOverObj.sixes}×6)
                  </span>
                  <span className="chart-legend">
                    <i className="dot-lime" /> Current <i className="dot-mint" /> Completed <i className="dot-red" /> Wicket
                  </span>
                </div>
              )}
            </div>
          )}

          {tab === 'manhattan' && (
            <div>
              <p className="chart-question">
                Over-by-over comparison between {match?.team_a || 'Innings 1'} and {match?.team_b || 'Innings 2'}
              </p>
              <div className="svg-chart-wrap">
                <svg viewBox="0 0 600 190" className="analytics-svg" role="img" aria-label="Manhattan comparison chart">
                  {[0.5, 1].map((frac) => (
                    <line
                      key={frac}
                      x1="28"
                      y1={160 - frac * 136}
                      x2="590"
                      y2={160 - frac * 136}
                      stroke="#29352E"
                      strokeDasharray="3 3"
                    />
                  ))}
                  {Array.from({ length: oversLimit }, (_, i) => i + 1).map((ovNum) => {
                    const o1 = innings1.overSummaries.find((o) => o.over === ovNum);
                    const o2 = innings2.overSummaries.find((o) => o.over === ovNum);
                    const groupX = 28 + (ovNum - 1) * 27.5;
                    const h1 = o1 ? Math.max(2, (o1.runs / maxOverRuns) * 136) : 0;
                    const h2 = o2 ? Math.max(2, (o2.runs / maxOverRuns) * 136) : 0;
                    return (
                      <g key={ovNum}>
                        {o1 && (
                          <rect x={groupX} y={160 - h1} width="10" height={h1} rx="2" fill="#45B8FF" />
                        )}
                        {o2 && (
                          <rect x={groupX + 11} y={160 - h2} width="10" height={h2} rx="2" fill="#C6FF3D" />
                        )}
                        {ovNum % 2 === 1 && (
                          <text x={groupX + 10} y="176" textAnchor="middle" fill="#9CAFA5" fontSize="9">
                            {ovNum}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
              <div className="chart-readout">
                <span className="chart-legend">
                  <i className="dot-blue" /> {match?.team_a || 'Innings 1'}
                  {hasInn2 && (
                    <>
                      {' '}
                      <i className="dot-lime" /> {match?.team_b || 'Innings 2'}
                    </>
                  )}
                </span>
              </div>
            </div>
          )}

          {tab === 'worm' && (
            <div>
              <p className="chart-question">
                Cumulative run progression{match?.target_runs ? ` vs required target (${match.target_runs})` : ''}
              </p>
              <div className="svg-chart-wrap">
                <svg viewBox="0 0 600 190" className="analytics-svg" role="img" aria-label="Worm cumulative runs graph">
                  {[0.25, 0.5, 0.75, 1].map((f) => (
                    <line key={f} x1="32" y1={160 - f * 136} x2="585" y2={160 - f * 136} stroke="#29352E" strokeDasharray="3 3" />
                  ))}
                  {match?.target_runs && (
                    <line
                      x1="32"
                      y1="160"
                      x2="585"
                      y2={160 - (match.target_runs / maxCumRuns) * 136}
                      stroke="#FFB547"
                      strokeWidth="1.5"
                      strokeDasharray="5 4"
                    />
                  )}
                  {[
                    { data: innings1.overSummaries, color: '#45B8FF' },
                    { data: innings2.overSummaries, color: '#C6FF3D' },
                  ].map(
                    ({ data, color }, idx) =>
                      data.length > 0 && (
                        <g key={idx}>
                          <polyline
                            fill="none"
                            stroke={color}
                            strokeWidth="2.5"
                            points={[
                              '32,160',
                              ...data.map((o) => {
                                const x = 32 + (o.over / oversLimit) * 553;
                                const y = 160 - (o.cumulativeRuns / maxCumRuns) * 136;
                                return `${x.toFixed(1)},${y.toFixed(1)}`;
                              }),
                            ].join(' ')}
                          />
                          {data
                            .filter((o) => o.wickets > 0)
                            .map((o) => (
                              <circle
                                key={o.over}
                                cx={32 + (o.over / oversLimit) * 553}
                                cy={160 - (o.cumulativeRuns / maxCumRuns) * 136}
                                r="4.5"
                                fill="#FF515F"
                                stroke="#090D0C"
                                strokeWidth="1.5"
                              />
                            ))}
                        </g>
                      )
                  )}
                </svg>
              </div>
              <div className="chart-readout">
                <span className="chart-legend">
                  <i className="dot-blue" /> Inn 1 <i className="dot-lime" /> Inn 2 <i className="dot-red" /> Wicket
                  {match?.target_runs ? ' · Dashed Amber: Required pace' : ''}
                </span>
              </div>
            </div>
          )}

          {tab === 'momentum' && (
            <div>
              <p className="chart-question">
                3-over rolling run rate (last 3 overs average) and wicket impact
              </p>
              <div className="momentum-list">
                {momentumData.slice(-8).map((m) => (
                  <div key={m.over} className="momentum-row">
                    <span className="m-over">Ov {m.over}</span>
                    <div className="m-bar-track">
                      <div
                        className="m-bar-fill"
                        style={{ width: `${Math.min(100, (m.rollingRR / 16) * 100)}%` }}
                      />
                    </div>
                    <span className="m-val">{m.rollingRR} RPO</span>
                    <span className="m-events">
                      {m.boundaries > 0 ? `${m.boundaries} bdy` : '—'}
                      {m.wickets > 0 ? ` • ${m.wickets}W` : ''}
                    </span>
                  </div>
                ))}
              </div>
              <p className="chart-note">
                Calculated as total runs divided by overs across a sliding 3-over window.
              </p>
            </div>
          )}

          {tab === 'partnerships' && (
            <div>
              <p className="chart-question">
                Batter contribution within each partnership
              </p>
              <div className="partnership-bars">
                {[
                  ...(currentInnings.currentPartnership ? [currentInnings.currentPartnership] : []),
                  ...[...currentInnings.partnerships].reverse(),
                ]
                  .slice(0, 6)
                  .map((p, idx) => {
                    const sumContrib = Math.max(1, p.batter1Runs + p.batter2Runs);
                    const pct1 = Math.round((p.batter1Runs / sumContrib) * 100);
                    return (
                      <div key={idx} className="p-bar-item">
                        <div className="p-bar-labels">
                          <span>
                            {p.batter1} <strong>{p.batter1Runs}</strong>
                          </span>
                          <span className="p-bar-mid">
                            {p.runs} ({p.balls}b){p.active ? ' • ACTIVE' : ''}
                          </span>
                          <span>
                            <strong>{p.batter2Runs}</strong> {p.batter2}
                          </span>
                        </div>
                        <div className="p-bar-track">
                          <div className="p-bar-left" style={{ width: `${pct1}%` }} />
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {tab === 'distribution' && (
            <div>
              <p className="chart-question">
                Scoring distribution (note: shot-direction coordinates are not recorded, so delivery outcome mix is shown)
              </p>
              <div className="dist-grid">
                {(
                  [
                    ['Dots', currentInnings.distribution.dots, '#9CAFA5'],
                    ['1s', currentInnings.distribution.ones, '#F5F7F4'],
                    ['2s', currentInnings.distribution.twos, '#36D6A0'],
                    ['3s', currentInnings.distribution.threes, '#36D6A0'],
                    ['4s', currentInnings.distribution.fours, '#45B8FF'],
                    ['6s', currentInnings.distribution.sixes, '#C6FF3D'],
                    ['Extras', currentInnings.distribution.extras, '#FFB547'],
                  ] as const
                ).map(([label, count, color]) => (
                  <div key={label} className="dist-cell">
                    <span className="dist-count" style={{ color }}>
                      {count}
                    </span>
                    <span className="dist-label">{label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
