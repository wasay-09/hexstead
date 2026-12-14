import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DevCard, GameView, Resource, ResourceCounts } from '../game/types';
import { RESOURCES } from '../game/types';
import { ResCardArt, DevCardArt } from '../ui/art';
import { anchors } from '../anim/fx';
import { DEV_BLURB, DEV_LABEL, RESOURCE_LABEL } from '../game/labels';
import { canPlayDevCard } from '../game/engine';
import { useBump } from './Players';
import { Dialog } from '../ui/controls';

/** Tap-to-trade: when set, resource cards become buttons that feed the trade bench. */
export interface HandPick {
  /** Cards already put on the bench, per resource. */
  counts: ResourceCounts | null;
  onPick: (r: Resource) => void;
  /** e.g. "Offer" / "Give to the bank". */
  verb: string;
  /** Per-resource: can this card be added right now? */
  can: (r: Resource) => boolean;
}

function ResSlot({ r, n, showEmpty, pick }: { r: Resource; n: number; showEmpty: boolean; pick?: HandPick }) {
  const bump = useBump(n);
  if (!n && !showEmpty) return null;
  const used = pick?.counts?.[r] ?? 0;
  const inner = (
    <>
      <span key={bump} className={`hcard__art ${bump ? 'pop' : ''}`}>
        <ResCardArt resource={r} />
        {n > 1 && <span className="hcard__stack" aria-hidden="true" />}
      </span>
      <span key={`n${bump}`} className={`hcard__count num ${bump ? 'bump' : ''}`}>
        {n}
      </span>
      {used > 0 && (
        <span className="hcard__used num" aria-hidden="true">
          −{used}
        </span>
      )}
    </>
  );
  return (
    <li className={`hcard ${n ? '' : 'is-empty'} ${pick && n ? 'is-pickable' : ''} ${used ? 'is-used' : ''}`} ref={anchors.ref(`hand:${r}`)} aria-label={pick && n > 0 ? undefined : `${RESOURCE_LABEL[r]}: ${n}`}>
      {pick && n > 0 ? (
        <button type="button" className="hcard__btn" disabled={!pick.can(r)} onClick={() => pick.onPick(r)} aria-label={`${pick.verb}: ${RESOURCE_LABEL[r]} from your hand (${n}${used ? `, ${used} on the table` : ''})`}>
          {inner}
        </button>
      ) : (
        inner
      )}
    </li>
  );
}

function devCounts(cards: DevCard[]) {
  const m = new Map<DevCard, number>();
  for (const c of cards) m.set(c, (m.get(c) ?? 0) + 1);
  return m;
}

export function Hand({ view, onPlay, compact, pick }: { view: GameView; onPlay: (card: DevCard) => void; compact?: boolean; pick?: HandPick }) {
  const hand = view.hand;
  const [open, setOpen] = useState<DevCard | null>(null);
  if (!hand || !view.me) return <div className="hand hand--spectator">Watching</div>;
  const me = view.me;
  const ready = devCounts(hand.devCards);
  const fresh = devCounts(hand.devCardsBoughtThisTurn);
  if (view.settings.mode === 'rush') for (const [c, k] of devCounts(view.rush?.boughtSinceRoll[me] ?? [])) fresh.set(c, Math.max(fresh.get(c) ?? 0, k));
  const kinds = [...new Set<DevCard>([...hand.devCards, ...hand.devCardsBoughtThisTurn])];
  const total = RESOURCES.reduce((s, r) => s + hand.resources[r], 0);

  return (
    <div className={`hand ${compact ? 'hand--compact' : ''}`}>
      <ul className="hand__res" ref={anchors.ref('hand')} aria-label={`Your resources, ${total} cards`}>
        {RESOURCES.map((r) => (
          <ResSlot key={r} r={r} n={hand.resources[r]} showEmpty pick={pick} />
        ))}
      </ul>
      <ul className="hand__dev" ref={anchors.ref('devhand')} aria-label="Your development cards">
        <AnimatePresence initial={false}>
          {kinds.map((c) => {
            const n = (ready.get(c) ?? 0) + hand.devCardsBoughtThisTurn.filter((x) => x === c).length;
            const freshN = fresh.get(c) ?? 0;
            const playable = canPlayDevCard(view, me, c);
            const allFresh = freshN >= n && c !== 'victoryPoint';
            return (
              <motion.li key={c} layout initial={{ opacity: 0, scale: 0.6, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.6 }} transition={{ type: 'spring', stiffness: 500, damping: 30 }}>
                <button
                  type="button"
                  className={`dcard ${playable ? 'is-playable' : ''} ${allFresh ? 'is-fresh' : ''}`}
                  onClick={() => setOpen(c)}
                  aria-label={`${DEV_LABEL[c]}${n > 1 ? `, ${n} cards` : ''}${allFresh ? ', bought this turn' : ''}${playable ? ', playable' : ''}`}
                >
                  <DevCardArt card={c} showTitle={false} />
                  {n > 1 && <span className="dcard__count num">{n}</span>}
                  {freshN > 0 && c !== 'victoryPoint' && <span className="dcard__new">new</span>}
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
        {kinds.length === 0 && !compact && <li className="hand__devempty">No development cards</li>}
      </ul>
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? DEV_LABEL[open] : ''} sub={open ? DEV_BLURB[open] : ''}>
        {open && (
          <div className="devmenu">
            <DevCardArt card={open} className="devmenu__art" />
            <div className="devmenu__actions">
              {open === 'victoryPoint' ? (
                <p className="muted">Landmarks score on their own. Keep it secret.</p>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn--primary btn--block btn--lg"
                    disabled={!canPlayDevCard(view, me, open)}
                    onClick={() => {
                      const c = open;
                      setOpen(null);
                      onPlay(c);
                    }}
                  >
                    Play {DEV_LABEL[open]}
                  </button>
                  {!canPlayDevCard(view, me, open) && <p className="devmenu__why">{whyNot(view, open)}</p>}
                </>
              )}
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

function whyNot(view: GameView, card: DevCard): string {
  const me = view.me!;
  const hand = view.hand!;
  if (view.settings.mode === 'rush') {
    if (view.rush?.devPlayedSinceRoll[me]) return 'One card per roll. Wait for the next roll.';
    if ((view.rush?.boughtSinceRoll[me] ?? []).includes(card) && !hand.devCards.some((c) => c === card)) return 'Bought since the last roll: playable after the next one.';
    if (card === 'knight' && view.rush?.robber) return 'The bandit is already on the move.';
    return 'Not right now.';
  }
  if (view.players[view.currentPlayer]?.id !== me) return 'You can play cards on your own turn.';
  if (view.devCardPlayedThisTurn) return 'One development card per turn.';
  if (!hand.devCards.includes(card)) return 'Bought this turn: playable from your next turn.';
  if (view.phase !== 'preRoll' && view.phase !== 'main') return 'Finish the current step first.';
  return 'Not right now.';
}
