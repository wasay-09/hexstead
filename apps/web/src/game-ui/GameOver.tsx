import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Crown, LogOut, RotateCcw, Map as MapIcon, Route, Shield, Landmark } from 'lucide-react';
import type { GameView, PublicPlayer } from '../game/types';
import { RESOURCES } from '../game/types';
import { Avatar } from '../ui/controls';
import { ResIcon, SettlementGlyph, CityGlyph } from '../ui/art';
import { ARMY_LABEL, ROAD_LABEL, pips } from '../game/labels';
import { totalCards } from '../game/engine';

interface Row {
  p: PublicPlayer;
  settlements: number;
  cities: number;
  vpCards: number;
  road: number;
  army: number;
  total: number;
}

function rows(view: GameView): Row[] {
  return view.players
    .map((p) => {
      let settlements = 0;
      let cities = 0;
      for (const b of Object.values(view.buildings)) {
        if (b.owner !== p.id) continue;
        if (b.kind === 'city') cities++;
        else settlements++;
      }
      const vpCards = (p.revealedDevCards ?? (p.id === view.me ? [...(view.hand?.devCards ?? []), ...(view.hand?.devCardsBoughtThisTurn ?? [])] : [])).filter((c) => c === 'victoryPoint').length;
      const road = p.hasLongestRoad ? 2 : 0;
      const army = p.hasLargestArmy ? 2 : 0;
      return { p, settlements, cities, vpCards, road, army, total: settlements + cities * 2 + vpCards + road + army };
    })
    .sort((a, b) => (a.p.id === view.winner ? -1 : b.p.id === view.winner ? 1 : b.total - a.total));
}

function plural(n: number, w: string) {
  return `${n} ${w}${n === 1 ? '' : 's'}`;
}

function DiceChart({ history }: { history: number[] }) {
  const counts = Array.from({ length: 11 }, (_, i) => history.filter((s) => s === i + 2).length);
  const n = history.length;
  const max = Math.max(1, ...counts, ...counts.map((_, i) => (n * pips(i + 2)) / 36));
  const W = 330;
  const H = 150;
  const bw = W / 11;
  const y = (v: number) => H - 18 - (v / max) * (H - 36);
  const expected = counts.map((_, i) => `${(i + 0.5) * bw},${y((n * pips(i + 2)) / 36)}`).join(' ');
  return (
    <figure className="dicechart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Dice rolls: ${counts.map((c, i) => `${i + 2} rolled ${c} times`).join(', ')}`}>
        {counts.map((c, i) => (
          <g key={i}>
            <motion.rect
              x={i * bw + 4}
              width={bw - 8}
              rx="4"
              className={i + 2 === 7 ? 'dicechart__bar dicechart__bar--seven' : 'dicechart__bar'}
              initial={{ y: H - 18, height: 0 }}
              animate={{ y: y(c), height: H - 18 - y(c) }}
              transition={{ delay: 0.4 + i * 0.04, type: 'spring', stiffness: 200, damping: 24 }}
            />
            {c > 0 && (
              <text x={(i + 0.5) * bw} y={y(c) - 4} textAnchor="middle" className="dicechart__val">
                {c}
              </text>
            )}
            <text x={(i + 0.5) * bw} y={H - 4} textAnchor="middle" className="dicechart__axis">
              {i + 2}
            </text>
          </g>
        ))}
        <polyline points={expected} className="dicechart__expected" />
      </svg>
      <figcaption>
        <span className="dicechart__key dicechart__key--bar" /> rolled ({n})
        <span className="dicechart__key dicechart__key--line" /> expected
      </figcaption>
    </figure>
  );
}

function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 34 }, (_, i) => ({
        left: (i * 37) % 100,
        delay: (i % 10) * 0.12,
        dur: 2.6 + ((i * 7) % 10) / 6,
        color: ['var(--pc-red)', 'var(--pc-blue)', 'var(--accent)', 'var(--pc-green)', 'var(--pc-purple)', 'var(--pc-orange)'][i % 6],
        rot: (i * 53) % 360,
        size: 8 + (i % 4) * 3,
      })),
    [],
  );
  return (
    <div className="confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <i key={i} style={{ left: `${p.left}%`, animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`, background: p.color, width: p.size, height: p.size * 1.15, ['--r' as string]: `${p.rot}deg` }} />
      ))}
    </div>
  );
}

export function GameOver({ view, isHost, onRematch, onLeave }: { view: GameView; isHost: boolean; onRematch: () => void; onLeave: () => void }) {
  const [hidden, setHidden] = useState(false);
  const list = rows(view);
  const winner = view.players.find((p) => p.id === view.winner);
  const iWon = view.winner === view.me;
  if (hidden) {
    return (
      <button type="button" className="gameover-pill btn btn--primary" onClick={() => setHidden(false)}>
        <Crown size={18} /> Results
      </button>
    );
  }
  return (
    <motion.div className="gameover" role="dialog" aria-modal="true" aria-labelledby="go-title" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
      <Confetti />
      <motion.div className="gameover__card" initial={{ y: 40, scale: 0.96, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 26, delay: 0.1 }}>
        <header className="gameover__head" style={{ ['--pc' as string]: `var(--pc-${winner?.color ?? 'white'})` }}>
          <motion.div className="gameover__crown" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ delay: 0.35, type: 'spring', stiffness: 300, damping: 14 }}>
            {winner && <Avatar name={winner.name} color={winner.color} size={72} />}
            <Crown className="gameover__crownicon" size={30} />
          </motion.div>
          <h2 id="go-title" className="display gameover__title">
            {iWon ? 'You settled the island!' : `${winner?.name ?? 'Someone'} wins`}
          </h2>
          <p className="muted">
            {list[0]?.total} points after {view.settings.mode === 'classic' && view.turn > 0 ? plural(view.turn, 'turn') : plural(view.diceHistory.length, 'roll')}
          </p>
        </header>

        <div className="gameover__grid">
          <section>
            <h3 className="gameover__h">Points</h3>
            <table className="ptable">
              <thead>
                <tr>
                  <th scope="col">Player</th>
                  <th scope="col" title="Settlements">
                    <SettlementGlyph color="var(--text-muted)" ink="var(--text)" size={16} />
                    <span className="sr-only">Settlements</span>
                  </th>
                  <th scope="col" title="Cities">
                    <CityGlyph color="var(--text-muted)" ink="var(--text)" size={16} />
                    <span className="sr-only">Cities</span>
                  </th>
                  <th scope="col" title="Landmark cards">
                    <Landmark size={15} />
                    <span className="sr-only">Landmark cards</span>
                  </th>
                  <th scope="col" title={ROAD_LABEL}>
                    <Route size={15} />
                    <span className="sr-only">{ROAD_LABEL}</span>
                  </th>
                  <th scope="col" title={ARMY_LABEL}>
                    <Shield size={15} />
                    <span className="sr-only">{ARMY_LABEL}</span>
                  </th>
                  <th scope="col">Total</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r, i) => (
                  <motion.tr key={r.p.id} className={r.p.id === view.winner ? 'is-winner' : ''} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.3 + i * 0.07 }}>
                    <th scope="row">
                      <span className="ptable__who">
                        <Avatar name={r.p.name} color={r.p.color} size={24} />
                        <span>{r.p.id === view.me ? 'You' : r.p.name}</span>
                      </span>
                    </th>
                    <td className="num">{r.settlements}</td>
                    <td className="num">{r.cities * 2}</td>
                    <td className="num">{r.vpCards}</td>
                    <td className="num">{r.road || '·'}</td>
                    <td className="num">{r.army || '·'}</td>
                    <td className="num ptable__total">{r.total}</td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </section>
          <section>
            <h3 className="gameover__h">Dice</h3>
            <DiceChart history={view.diceHistory} />
          </section>
          <section className="gameover__stats">
            <h3 className="gameover__h">Stats</h3>
            <div className="stats">
              {list.map((r) => {
                const s = r.p.stats;
                return (
                  <div key={r.p.id} className="stats__card" style={{ ['--pc' as string]: `var(--pc-${r.p.color})` }}>
                    <div className="stats__who">
                      <Avatar name={r.p.name} color={r.p.color} size={20} /> {r.p.id === view.me ? 'You' : r.p.name}
                    </div>
                    {s ? (
                      <>
                        <div className="stats__res">
                          {RESOURCES.map((res) => (
                            <span key={res}>
                              <ResIcon resource={res} size={14} /> <span className="num">{s.resourcesGained[res]}</span>
                            </span>
                          ))}
                        </div>
                        <dl className="stats__dl">
                          <div>
                            <dt>Collected</dt>
                            <dd className="num">{totalCards(s.resourcesGained)}</dd>
                          </div>
                          <div>
                            <dt>Stolen</dt>
                            <dd className="num">{s.resourcesStolen}</dd>
                          </div>
                          <div>
                            <dt>Lost</dt>
                            <dd className="num">{s.resourcesLostToRobber}</dd>
                          </div>
                          <div>
                            <dt>Cards bought</dt>
                            <dd className="num">{s.devCardsBought}</dd>
                          </div>
                          <div>
                            <dt>Trades</dt>
                            <dd className="num">{s.tradesMade}</dd>
                          </div>
                        </dl>
                      </>
                    ) : (
                      <p className="muted">No stats</p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <footer className="gameover__foot">
          <button type="button" className="btn btn--ghost" onClick={() => setHidden(true)}>
            <MapIcon size={18} /> <span className="gameover__seelong">See the board</span><span className="gameover__seeshort">Board</span>
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={onLeave}>
            <LogOut size={18} /> Leave
          </button>
          {isHost ? (
            <button type="button" className="btn btn--primary" onClick={onRematch}>
              <RotateCcw size={18} /> Rematch
            </button>
          ) : (
            <span className="muted gameover__wait">The host can start a rematch</span>
          )}
        </footer>
      </motion.div>
    </motion.div>
  );
}
