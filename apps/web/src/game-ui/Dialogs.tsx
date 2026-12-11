import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { Action, GameView, PlayerId, Resource, ResourceCounts } from '../game/types';
import { RESOURCES } from '../game/types';
import { emptyCounts, totalCards } from '../game/engine';
import { ResCardArt, ResIcon } from '../ui/art';
import { RESOURCE_LABEL, DEV_LABEL } from '../game/labels';
import { Avatar, Dialog, Spinner, Stepper } from '../ui/controls';

export function DiscardDialog({ view, owed, act, busy }: { view: GameView; owed: number; act: (a: Action) => void; busy: boolean }) {
  const hand = view.hand?.resources ?? emptyCounts();
  const [pick, setPick] = useState<ResourceCounts>(emptyCounts());
  useEffect(() => setPick(emptyCounts()), [owed]);
  const n = totalCards(pick);
  return (
    <Dialog open title={`Discard ${owed} card${owed > 1 ? 's' : ''}`} sub="A seven came up and you hold too many. Choose which to let go.">
      <ul className="discard">
        {RESOURCES.map((r) => (
          <li key={r} className={`discard__row ${hand[r] ? '' : 'is-empty'}`}>
            <ResCardArt resource={r} className="discard__art" />
            <span className="discard__name">
              {RESOURCE_LABEL[r]}
              <span className="muted num"> · {hand[r] - pick[r]} left</span>
            </span>
            <Stepper label={`Discard ${RESOURCE_LABEL[r]}`} value={pick[r]} min={0} max={Math.min(hand[r], pick[r] + (owed - n))} onChange={(v) => setPick({ ...pick, [r]: v })} />
          </li>
        ))}
      </ul>
      <div className="discard__meter" aria-hidden="true">
        {Array.from({ length: owed }, (_, i) => (
          <i key={i} className={i < n ? 'is-on' : ''} />
        ))}
      </div>
      <button type="button" className="btn btn--primary btn--block btn--lg" disabled={n !== owed || busy} onClick={() => act({ type: 'discard', resources: pick })}>
        {busy ? <Spinner /> : <Check size={18} />} {n === owed ? 'Discard these' : `Pick ${owed - n} more`}
      </button>
    </Dialog>
  );
}

export function StealDialog({ view, candidates, act, busy }: { view: GameView; candidates: PlayerId[]; act: (a: Action) => void; busy: boolean }) {
  return (
    <Dialog open title="Who do you rob?" sub="You take one card at random from the player you pick.">
      <ul className="victims">
        {candidates.map((id) => {
          const p = view.players.find((x) => x.id === id);
          if (!p) return null;
          return (
            <li key={id}>
              <button type="button" className="victim" disabled={busy} onClick={() => act({ type: 'steal', victim: id })} style={{ ['--pc' as string]: `var(--pc-${p.color})` }}>
                <Avatar name={p.name} color={p.color} size={40} />
                <span className="victim__name">{p.name}</span>
                <span className="victim__cards">
                  <span className="num">{p.resourceCount}</span> card{p.resourceCount === 1 ? '' : 's'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

export function PlentyDialog({ view, open, onClose, act }: { view: GameView; open: boolean; onClose: () => void; act: (a: Action) => void }) {
  const [sel, setSel] = useState<Resource[]>([]);
  useEffect(() => {
    if (open) setSel([]);
  }, [open]);
  const left = (r: Resource) => (view.bank ? view.bank[r] - sel.filter((x) => x === r).length : 99);
  return (
    <Dialog open={open} onClose={onClose} title={DEV_LABEL.yearOfPlenty} sub="Pick any two resources from the bank. The same one twice is fine.">
      <div className="picker picker--big" role="group" aria-label="Choose resources">
        {RESOURCES.map((r) => (
          <button key={r} type="button" className="picker__btn" disabled={sel.length >= 2 || left(r) <= 0} onClick={() => setSel([...sel, r])} aria-label={`Take ${RESOURCE_LABEL[r]}`}>
            <ResIcon resource={r} size={40} title={false} />
            {view.bank && <span className="picker__sub num">{left(r)}</span>}
          </button>
        ))}
      </div>
      <div className="pick-slots">
        {[0, 1].map((i) => (
          <button key={i} type="button" className="pick-slot" disabled={!sel[i]} onClick={() => setSel(sel.filter((_, j) => j !== i))} aria-label={sel[i] ? `Remove ${RESOURCE_LABEL[sel[i]]}` : 'Empty slot'}>
            {sel[i] ? <ResCardArt resource={sel[i]} /> : <span>?</span>}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="btn btn--primary btn--block btn--lg"
        disabled={sel.length !== 2}
        onClick={() => {
          act({ type: 'playYearOfPlenty', resources: [sel[0], sel[1]] });
          onClose();
        }}
      >
        <Check size={18} /> Take them
      </button>
    </Dialog>
  );
}

export function MonopolyDialog({ open, onClose, act }: { open: boolean; onClose: () => void; act: (a: Action) => void }) {
  const [sel, setSel] = useState<Resource | null>(null);
  useEffect(() => {
    if (open) setSel(null);
  }, [open]);
  return (
    <Dialog open={open} onClose={onClose} title={DEV_LABEL.monopoly} sub="Name one resource. Everyone else hands you every card of it.">
      <div className="picker picker--big" role="radiogroup" aria-label="Choose a resource">
        {RESOURCES.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={sel === r} className={`picker__btn ${sel === r ? 'is-on' : ''}`} onClick={() => setSel(r)} aria-label={RESOURCE_LABEL[r]}>
            <ResIcon resource={r} size={40} title={false} />
            <span className="picker__sub">{RESOURCE_LABEL[r]}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="btn btn--primary btn--block btn--lg"
        disabled={!sel}
        onClick={() => {
          if (sel) act({ type: 'playMonopoly', resource: sel });
          onClose();
        }}
      >
        <Check size={18} /> {sel ? `Collect all ${RESOURCE_LABEL[sel]}` : 'Pick a resource'}
      </button>
    </Dialog>
  );
}
