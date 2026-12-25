import React, { useState } from 'react';
import type { Match } from '../../types';
import type { InningsComputed } from '../../utils/cricket';

interface LiveScorecardProps {
  match: Match | null;
  innings1: InningsComputed;
  innings2: InningsComputed;
}

export function LiveScorecard({ match, innings1, innings2 }: LiveScorecardProps) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(
    match?.current_innings === 2 ? 2 : 1
  );

  const hasInn2 = innings2.legalBalls > 0 || innings2.runs > 0 || match?.current_innings === 2;
  const inn = selectedInnings === 2 && hasInn2 ? innings2 : innings1;
  const teamName =
    selectedInnings === 1
      ? match?.team_a || 'Mumbai Mavericks'
      : match?.team_b || 'Bengaluru Blasters';

  return (
    <section className="panel-section" aria-labelledby="scorecard-heading">
      <div className="section-header">
        <h2 id="scorecard-heading" className="section-title">
          LIVE SCORECARD
        </h2>
        <div className="seg-control" role="tablist" aria-label="Innings selector">
          <button
            type="button"
            role="tab"
            aria-selected={selectedInnings === 1}
            className={`seg-btn ${selectedInnings === 1 ? 'is-active' : ''}`}
            onClick={() => setSelectedInnings(1)}
          >
            {match?.team_a || '1st Inn'} ({innings1.runs}/{innings1.wickets})
          </button>
          {hasInn2 && (
            <button
              type="button"
              role="tab"
              aria-selected={selectedInnings === 2}
              className={`seg-btn ${selectedInnings === 2 ? 'is-active' : ''}`}
              onClick={() => setSelectedInnings(2)}
            >
              {match?.team_b || '2nd Inn'} ({innings2.runs}/{innings2.wickets})
            </button>
          )}
        </div>
      </div>

      {inn.batters.length === 0 ? (
        <div className="empty-state">No deliveries recorded in {teamName} innings yet.</div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="pro-table" aria-label="Batting scorecard">
              <thead>
                <tr>
                  <th>Batter</th>
                  <th className="num">R</th>
                  <th className="num">B</th>
                  <th className="num">4s</th>
                  <th className="num">6s</th>
                  <th className="num">SR</th>
                </tr>
              </thead>
              <tbody>
                {inn.batters.map((b) => {
                  const isStriker = !b.out && b.name === inn.striker;
                  const isNonStriker = !b.out && b.name === inn.nonStriker;
                  return (
                    <tr key={b.name} className={isStriker || isNonStriker ? 'is-active-row' : ''}>
                      <td>
                        <div className="player-name-cell">
                          <span className="player-name">
                            {b.name}
                            {isStriker && <span className="striker-badge" title="On strike">*</span>}
                          </span>
                          <span className="dismissal-sub">
                            {b.out ? b.dismissal || 'out' : 'not out'}
                          </span>
                        </div>
                      </td>
                      <td className="num strong">{b.runs}</td>
                      <td className="num">{b.balls}</td>
                      <td className="num">{b.fours}</td>
                      <td className="num">{b.sixes}</td>
                      <td className="num">{b.strikeRate.toFixed(1)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="extras-total-bar">
            <div>
              <span className="muted-label">EXTRAS</span>{' '}
              <strong>{inn.extras.total}</strong>{' '}
              <span className="extras-detail">
                (wd {inn.extras.wides}, nb {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes})
              </span>
            </div>
            <div>
              <span className="muted-label">TOTAL</span>{' '}
              <strong>
                {inn.runs}/{inn.wickets}
              </strong>{' '}
              <span className="extras-detail">({inn.overs} ov, RR {inn.runRate})</span>
            </div>
          </div>

          <div className="table-scroll" style={{ marginTop: '1rem' }}>
            <table className="pro-table" aria-label="Bowling scorecard">
              <thead>
                <tr>
                  <th>Bowler</th>
                  <th className="num">O</th>
                  <th className="num">M</th>
                  <th className="num">R</th>
                  <th className="num">W</th>
                  <th className="num">ECON</th>
                </tr>
              </thead>
              <tbody>
                {inn.bowlers.map((bw) => {
                  const isCurrent = bw.name === inn.currentBowler;
                  return (
                    <tr key={bw.name} className={isCurrent ? 'is-active-row' : ''}>
                      <td>
                        <span className="player-name">
                          {bw.name}
                          {isCurrent && <span className="bowler-live-tag">BOWLING</span>}
                        </span>
                      </td>
                      <td className="num">{bw.overs}</td>
                      <td className="num">{bw.maidens}</td>
                      <td className="num">{bw.runs}</td>
                      <td className="num strong">{bw.wickets}</td>
                      <td className="num">{bw.economy.toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {inn.fallOfWickets.length > 0 && (
            <div className="fow-section">
              <h3 className="sub-heading">FALL OF WICKETS</h3>
              <div className="fow-list">
                {inn.fallOfWickets.map((f) => (
                  <span key={f.wicketNumber} className="fow-chip">
                    <strong>
                      {f.score}-{f.wicketNumber}
                    </strong>{' '}
                    ({f.batter}, {f.overs})
                  </span>
                ))}
              </div>
            </div>
          )}

          {(inn.currentPartnership || inn.partnerships.length > 0) && (
            <div className="partnerships-section">
              <h3 className="sub-heading">PARTNERSHIPS</h3>
              <div className="partnership-grid">
                {[...(inn.currentPartnership ? [inn.currentPartnership] : []), ...[...inn.partnerships].reverse()]
                  .slice(0, 4)
                  .map((p, idx) => (
                    <div key={idx} className={`partnership-row ${p.active ? 'is-current' : ''}`}>
                      <span className="p-batters">
                        {p.batter1} ({p.batter1Runs}) + {p.batter2} ({p.batter2Runs})
                      </span>
                      <span className="p-total">
                        <strong>{p.runs}</strong> ({p.balls}b)
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
