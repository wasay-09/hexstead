import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowDown, Check, Landmark, Users, X, CornerUpLeft, Clock } from 'lucide-react';
import type { Action, GameView, PlayerId, Resource, ResourceCounts, TradeOffer } from '../game/types';
import { RESOURCES } from '../game/types';
import { canAfford, emptyCounts, totalCards, tradeRatios } from '../game/engine';
import { ResIcon } from '../ui/art';
import { RESOURCE_LABEL } from '../game/labels';
import { Avatar, Segmented, Spinner } from '../ui/controls';
import { Cards } from '../game/log';

export interface ComposerSeed {
  tab: 'bank' | 'players';
  give?: ResourceCounts;
  get?: ResourceCounts;
  counterTo?: string;
  to?: PlayerId[];
}

function add(c: ResourceCounts, r: Resource, n: number): ResourceCounts {
  return { ...c, [r]: Math.max(0, c[r] + n) };
}

function Tray({ counts, onRemove, empty, label }: { counts: ResourceCounts; onRemove: (r: Resource) => void; empty: string; label: string }) {
  const items = RESOURCES.flatMap((r) => Array.from({ length: counts[r] }, (_, i) => ({ r, i })));
  return (
    <div className="tray" aria-label={label}>
      <AnimatePresence initial={false} mode="popLayout">
        {items.length === 0 ? (
          <motion.span key="empty" className="tray__empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {empty}
          </motion.span>
        ) : (
          items.map(({ r, i }) => (
            <motion.button
              layout
              key={`${r}${i}`}
              type="button"
              className="tray__card"
              onClick={() => onRemove(r)}
              aria-label={`Remove one ${RESOURCE_LABEL[r]}`}
              initial={{ opacity: 0, y: 10, scale: 0.7 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{ type: 'spring', stiffness: 600, damping: 32 }}
            >
              <ResIcon resource={r} size={28} title={false} />
            </motion.button>
          ))
        )}
      </AnimatePresence>
    </div>
  );
}

function Picker({
  onPick,
  disabled,
  badge,
  sub,
  label,
}: {
  onPick: (r: Resource) => void;
  disabled: (r: Resource) => boolean;
  badge?: (r: Resource) => string | null;
  sub?: (r: Resource) => string | null;
  label: string;
}) {
  return (
    <div className="picker" role="group" aria-label={label}>
      {RESOURCES.map((r) => (
        <button key={r} type="button" className="picker__btn" disabled={disabled(r)} onClick={() => onPick(r)} aria-label={`${label}: ${RESOURCE_LABEL[r]}${sub?.(r) ? `, ${sub(r)}` : ''}`}>
          <ResIcon resource={r} size={34} title={false} />
          {badge?.(r) && <span className="picker__badge">{badge(r)}</span>}
          {sub?.(r) != null && <span className="picker__sub num">{sub(r)}</span>}
        </button>
      ))}
    </div>
  );
}

export function TradeComposer({ view, seed, act, onDone, busy }: { view: GameView; seed: ComposerSeed; act: (a: Action) => void; onDone: () => void; busy: boolean }) {
  const me = view.me!;
  const hand = view.hand!.resources;
  const rush = view.settings.mode === 'rush';
  const [tab, setTab] = useState<'bank' | 'players'>(seed.tab);
  const [give, setGive] = useState<ResourceCounts>(seed.give ?? emptyCounts());
  const [get, setGet] = useState<ResourceCounts>(seed.get ?? emptyCounts());
  const others = view.players.filter((p) => p.id !== me);
  const [to, setTo] = useState<PlayerId[]>(seed.to ?? others.map((p) => p.id));
  const ratios = useMemo(() => tradeRatios(view, me), [view, me]);
  const counter = !!seed.counterTo;

  useEffect(() => {
    if (!counter) {
      setGive(emptyCounts());
      setGet(emptyCounts());
    }
  }, [tab, counter]);

  const credits = RESOURCES.reduce((s, r) => s + Math.floor(give[r] / ratios[r]), 0);
  const getN = totalCards(get);

  if (tab === 'bank') {
    const remaining = credits - getN;
    const ok = credits > 0 && remaining === 0 && RESOURCES.every((r) => give[r] % ratios[r] === 0);
    return (
      <div className="composer">
        {!counter && (
          <Segmented
            label="Trade with"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'bank', label: <span className="seg-ico"><Landmark size={15} /> Bank &amp; harbours</span> },
              { value: 'players', label: <span className="seg-ico"><Users size={15} /> Players</span> },
            ]}
          />
        )}
        <section className="composer__sec">
          <h3 className="composer__h">You give</h3>
          <Picker
            label="Give to the bank"
            onPick={(r) => {
              setGive(add(give, r, ratios[r]));
              if (get[r]) setGet(add(get, r, -get[r]));
            }}
            disabled={(r) => hand[r] - give[r] < ratios[r]}
            badge={(r) => `${ratios[r]}:1`}
            sub={(r) => String(hand[r] - give[r])}
          />
          <Tray counts={give} onRemove={(r) => setGive(add(give, r, -ratios[r]))} empty="Tap a resource above" label="Cards you give" />
        </section>
        <div className="composer__arrow" aria-hidden="true">
          <ArrowDown size={18} />
        </div>
        <section className="composer__sec">
          <h3 className="composer__h">
            You get {credits > 0 && <span className="muted">({getN}/{credits})</span>}
          </h3>
          <Picker
            label="Take from the bank"
            onPick={(r) => setGet(add(get, r, 1))}
            disabled={(r) => give[r] > 0 || remaining <= 0 || (view.bank ? view.bank[r] - get[r] <= 0 : false)}
            sub={view.bank ? (r) => String(view.bank![r] - get[r]) : undefined}
          />
          <Tray counts={get} onRemove={(r) => setGet(add(get, r, -1))} empty={credits ? `Pick ${credits} card${credits > 1 ? 's' : ''}` : 'Give something first'} label="Cards you get" />
        </section>
        <button
          type="button"
          className="btn btn--primary btn--block btn--lg"
          disabled={!ok || busy}
          onClick={() => {
            act({ type: 'bankTrade', give, get });
            onDone();
          }}
        >
          {busy ? <Spinner /> : <Check size={18} />} Trade with the bank
        </button>
      </div>
    );
  }

  const ok = totalCards(give) > 0 && getN > 0 && canAfford(hand, give) && to.length > 0;
  return (
    <div className="composer">
      {!counter && (
        <Segmented
          label="Trade with"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'bank', label: <span className="seg-ico"><Landmark size={15} /> Bank &amp; harbours</span> },
            { value: 'players', label: <span className="seg-ico"><Users size={15} /> Players</span> },
          ]}
        />
      )}
      <section className="composer__sec">
        <h3 className="composer__h">You give</h3>
        <Picker label="Offer" onPick={(r) => { setGive(add(give, r, 1)); if (get[r]) setGet(add(get, r, -get[r])); }} disabled={(r) => hand[r] - give[r] <= 0} sub={(r) => String(hand[r] - give[r])} />
        <Tray counts={give} onRemove={(r) => setGive(add(give, r, -1))} empty="Pick cards from your hand" label="Cards you offer" />
      </section>
      <div className="composer__arrow" aria-hidden="true">
        <ArrowDown size={18} />
      </div>
      <section className="composer__sec">
        <h3 className="composer__h">You want</h3>
        <Picker label="Ask for" onPick={(r) => { setGet(add(get, r, 1)); if (give[r]) setGive(add(give, r, -give[r])); }} disabled={() => false} />
        <Tray counts={get} onRemove={(r) => setGet(add(get, r, -1))} empty="Pick what you want" label="Cards you ask for" />
      </section>
      {!counter && (
        <section className="composer__sec">
          <h3 className="composer__h">Send to</h3>
          <div className="composer__to">
            {others.map((p) => {
              const on = to.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`tochip ${on ? 'is-on' : ''}`}
                  aria-pressed={on}
                  onClick={() => setTo(on ? to.filter((x) => x !== p.id) : [...to, p.id])}
                  style={{ ['--pc' as string]: `var(--pc-${p.color})` }}
                >
                  <Avatar name={p.name} color={p.color} size={22} />
                  <span>{p.name}</span>
                  <span className="muted num">{p.resourceCount}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
      <button
        type="button"
        className="btn btn--primary btn--block btn--lg"
        disabled={!ok || busy}
        onClick={() => {
          act({ type: 'offerTrade', give, get, to: counter ? undefined : to.length === others.length && !rush ? undefined : to, counterTo: seed.counterTo });
          onDone();
        }}
      >
        {busy ? <Spinner /> : <Check size={18} />} {counter ? 'Send counter-offer' : 'Send offer'}
      </button>
    </div>
  );
}

// ── Open offers ─────────────────────────────────────────────────────────

function Resp({ s }: { s: 'pending' | 'accepted' | 'declined' }) {
  if (s === 'accepted') return <Check size={14} className="resp resp--yes" aria-label="accepted" />;
  if (s === 'declined') return <X size={14} className="resp resp--no" aria-label="declined" />;
  return <Clock size={13} className="resp resp--wait" aria-label="thinking" />;
}

function OfferCard({ view, o, act, onCounter }: { view: GameView; o: TradeOffer; act: (a: Action) => void; onCounter: (o: TradeOffer) => void }) {
  const me = view.me!;
  const hand = view.hand?.resources ?? null;
  const from = view.players.find((p) => p.id === o.from);
  const rush = view.settings.mode === 'rush';
  const mine = o.from === me;

  if (mine) {
    return (
      <motion.li layout className="offer offer--mine" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 30 }}>
        <div className="offer__line">
          <span className="offer__who">{o.counterTo ? 'Your counter' : 'Your offer'}</span>
          <span className="offer__deal">
            <Cards counts={o.give} /> <span className="offer__for">for</span> <Cards counts={o.get} />
          </span>
        </div>
        <ul className="offer__resps">
          {o.to.map((pid) => {
            const p = view.players.find((x) => x.id === pid);
            if (!p) return null;
            const s = o.responses[pid] ?? 'pending';
            return (
              <li key={pid} className={`offer__resp offer__resp--${s}`}>
                <Avatar name={p.name} color={p.color} size={22} />
                <span className="offer__rname">{p.name}</span>
                <Resp s={s} />
                {s === 'accepted' && (
                  <button type="button" className="btn btn--sm btn--primary" onClick={() => act({ type: 'confirmTrade', offerId: o.id, withPlayer: pid })}>
                    Trade
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <button type="button" className="btn btn--sm btn--ghost offer__cancel" onClick={() => act({ type: 'cancelTrade', offerId: o.id })}>
          <X size={14} /> Withdraw
        </button>
      </motion.li>
    );
  }

  if (!o.to.includes(me)) return null;
  const my = o.responses[me] ?? 'pending';
  const affordable = canAfford(hand, o.get);
  if (rush && !affordable) return null;
  if (my === 'declined') return null;
  return (
    <motion.li layout className="offer" style={{ ['--pc' as string]: `var(--pc-${from?.color ?? 'white'})` }} initial={{ opacity: 0, y: 12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: -30 }}>
      <div className="offer__line">
        {from && <Avatar name={from.name} color={from.color} size={24} />}
        <span className="offer__who">{from?.name ?? 'Someone'}{o.counterTo ? ' counters' : ''}</span>
      </div>
      <div className="offer__swap">
        <span>
          <span className="offer__tag">You get</span> <Cards counts={o.give} />
        </span>
        <span>
          <span className="offer__tag">You give</span> <Cards counts={o.get} />
        </span>
      </div>
      <div className="offer__btns">
        {my === 'accepted' ? (
          <span className="offer__waiting">
            <Spinner size={14} /> Waiting for {from?.name}
          </span>
        ) : (
          <button type="button" className="btn btn--sm btn--primary" disabled={!affordable} onClick={() => act({ type: 'respondTrade', offerId: o.id, response: 'accept' })} title={affordable ? undefined : "You don't have those cards"}>
            <Check size={14} /> Accept
          </button>
        )}
        <button type="button" className="btn btn--sm" onClick={() => act({ type: 'respondTrade', offerId: o.id, response: 'decline' })}>
          <X size={14} /> {my === 'accepted' ? 'Back out' : 'Decline'}
        </button>
        {!rush && !o.counterTo && my !== 'accepted' && (
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => onCounter(o)}>
            <CornerUpLeft size={14} /> Counter
          </button>
        )}
      </div>
    </motion.li>
  );
}

export function Offers({ view, act, onCounter }: { view: GameView; act: (a: Action) => void; onCounter: (o: TradeOffer) => void }) {
  if (!view.me) return null;
  const me = view.me;
  const relevant = view.trades.filter((o) => o.from === me || (o.to.includes(me) && o.responses[me] !== 'declined'));
  return (
    <ul className="offers" aria-label="Trade offers" aria-live="polite">
      <AnimatePresence initial={false}>
        {relevant.map((o) => (
          <OfferCard key={o.id} view={view} o={o} act={act} onCounter={onCounter} />
        ))}
      </AnimatePresence>
    </ul>
  );
}

export function hasVisibleOffers(view: GameView): boolean {
  if (!view.me) return false;
  const me = view.me;
  const hand = view.hand?.resources ?? null;
  return view.trades.some((o) => o.from === me || (o.to.includes(me) && o.responses[me] !== 'declined' && (view.settings.mode !== 'rush' || canAfford(hand, o.get))));
}
