// Trading UI: a docked trade bench (players / bank & harbours) that sits over the bottom of the
// board so the hand stays tappable, live offer cards right above the hand, per-player response
// status with one-tap "Trade with …", a quiet ticker for other people's trades, and receipts.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeftRight, Check, CornerUpLeft, Landmark, Minus, Users, X, ArrowRight, Undo2 } from 'lucide-react';
import type { Action, GameEvent, GameView, PlayerId, Resource, ResourceCounts, TradeOffer } from '../game/types';
import { RESOURCES } from '../game/types';
import { canAfford, emptyCounts, playerById, totalCards, tradeRatios } from '../game/engine';
import { ResIcon } from '../ui/art';
import { RESOURCE_LABEL } from '../game/labels';
import { Avatar, Segmented, Spinner } from '../ui/controls';
import '../styles/trade.css';

/** Rush offers close after this long (server `tradeExpiryMs`). */
export const RUSH_OFFER_MS = 10_000;

// ── Draft (composer state lives in GameScreen so the hand can feed it) ──────

export type TradeTab = 'players' | 'bank';
export interface TradeDraft {
  tab: TradeTab;
  give: ResourceCounts;
  get: ResourceCounts;
  /** Recipients (player tab). */
  to: PlayerId[];
  /** Counter-offer to this offer id (players tab, fixed recipient). */
  counterTo?: string;
}

let lastTab: TradeTab = 'players';

function add(c: ResourceCounts, r: Resource, n: number): ResourceCounts {
  return { ...c, [r]: Math.max(0, c[r] + n) };
}
function cleared(c: ResourceCounts, r: Resource): ResourceCounts {
  return c[r] ? { ...c, [r]: 0 } : c;
}

export function useTradeDraft(view: GameView) {
  const [draft, setDraft] = useState<TradeDraft | null>(null);
  const me = view.me;
  const others = useMemo(() => view.players.filter((p) => p.id !== me).map((p) => p.id), [view.players, me]);
  const hand = view.hand?.resources ?? null;
  const ratios = useMemo(() => (me ? tradeRatios(view, me) : null), [view, me]);

  const open = useCallback(
    (seed?: Partial<TradeDraft>) => {
      const tab = seed?.counterTo ? 'players' : (seed?.tab ?? lastTab);
      setDraft({ tab, give: seed?.give ?? emptyCounts(), get: seed?.get ?? emptyCounts(), to: seed?.to ?? others, counterTo: seed?.counterTo });
    },
    [others],
  );
  const close = useCallback(() => setDraft(null), []);
  const setTab = useCallback((tab: TradeTab) => {
    lastTab = tab;
    setDraft((d) => (d ? { ...d, tab, give: emptyCounts(), get: emptyCounts() } : d));
  }, []);

  /** +1 to give (players) or +1 batch (bank); also opens the bench when it's closed. */
  const giveMore = useCallback(
    (r: Resource) => {
      if (!hand || !ratios) return;
      setDraft((d) => {
        const base: TradeDraft = d ?? { tab: lastTab, give: emptyCounts(), get: emptyCounts(), to: others };
        const step = base.tab === 'bank' ? ratios[r] : 1;
        if (hand[r] - base.give[r] < step) return d ?? base;
        return { ...base, give: add(base.give, r, step), get: cleared(base.get, r) };
      });
    },
    [hand, ratios, others],
  );

  // keep the draft honest when the hand shrinks (a trade went through, a seven, …)
  useEffect(() => {
    if (!draft || !hand || !ratios) return;
    let changed = false;
    const give = { ...draft.give };
    for (const r of RESOURCES) {
      const step = draft.tab === 'bank' ? ratios[r] : 1;
      while (give[r] > hand[r]) {
        give[r] = Math.max(0, give[r] - step);
        changed = true;
      }
    }
    if (changed) setDraft({ ...draft, give });
  }, [draft, hand, ratios]);

  return useMemo(() => ({ draft, setDraft, open, close, setTab, giveMore }), [draft, open, close, setTab, giveMore]);
}

// ── Small pieces ────────────────────────────────────────────────────────

/** Resource tokens with explicit counts, e.g. [brick 2] [ore 1]. `short` marks cards you lack. */
export function Tokens({ counts, short, size = 22 }: { counts: ResourceCounts; short?: Partial<ResourceCounts>; size?: number }) {
  const parts = RESOURCES.filter((r) => counts[r] > 0);
  return (
    <span className="toks">
      {parts.map((r) => (
        <span key={r} className={`tok ${short?.[r] ? 'is-short' : ''}`} title={`${counts[r]} ${RESOURCE_LABEL[r]}`}>
          <ResIcon resource={r} size={size} title={false} />
          <b className="num">{counts[r]}</b>
        </span>
      ))}
    </span>
  );
}

function dealText(c: ResourceCounts) {
  return RESOURCES.filter((r) => c[r])
    .map((r) => `${c[r]} ${RESOURCE_LABEL[r]}`)
    .join(', ');
}

function shortOf(hand: ResourceCounts | null, need: ResourceCounts): ResourceCounts {
  const s = emptyCounts();
  for (const r of RESOURCES) s[r] = Math.max(0, need[r] - (hand?.[r] ?? 0));
  return s;
}

/** First time this client saw each offer: drives the Rush expiry bar. */
const firstSeen = new Map<string, number>();
function seenAt(id: string) {
  let t = firstSeen.get(id);
  if (t === undefined) {
    t = Date.now();
    firstSeen.set(id, t);
  }
  return t;
}

function ExpiryBar({ id }: { id: string }) {
  // computed once: changing animation-delay on a running animation would count the time twice
  const [elapsed] = useState(() => Math.min(RUSH_OFFER_MS, Date.now() - seenAt(id)));
  return (
    <span className="tcard__expiry" aria-hidden="true">
      <span style={{ animationDuration: `${RUSH_OFFER_MS}ms`, animationDelay: `-${elapsed}ms` }} />
    </span>
  );
}

function RChip({
  r,
  n,
  sub,
  disabled,
  onAdd,
  onRemove,
  verb,
}: {
  r: Resource;
  n: number;
  sub?: ReactNode;
  disabled: boolean;
  onAdd: () => void;
  onRemove: () => void;
  verb: string;
}) {
  return (
    <div className={`rchip ${n ? 'is-on' : ''}`}>
      <button type="button" className="rchip__add" disabled={disabled} onClick={onAdd} aria-label={`${verb} ${RESOURCE_LABEL[r]}${n ? `, ${n} picked` : ''}`}>
        <ResIcon resource={r} size={30} title={false} />
        <span className="rchip__sub num">{sub}</span>
      </button>
      {n > 0 && (
        <>
          <span className="rchip__n num" aria-hidden="true">
            {n}
          </span>
          <button type="button" className="rchip__minus" onClick={onRemove} aria-label={`One less ${RESOURCE_LABEL[r]}`}>
            <Minus size={14} strokeWidth={3} />
          </button>
        </>
      )}
    </div>
  );
}

// ── Composer ────────────────────────────────────────────────────────────

export function TradeComposer({
  view,
  draft,
  setDraft,
  setTab,
  act,
  onClose,
  busy,
  canBank,
  canOffer,
}: {
  view: GameView;
  draft: TradeDraft;
  setDraft: (d: TradeDraft) => void;
  setTab: (t: TradeTab) => void;
  act: (a: Action) => void;
  onClose: () => void;
  busy: boolean;
  canBank: boolean;
  canOffer: boolean;
}) {
  const me = view.me!;
  const hand = view.hand!.resources;
  const ratios = useMemo(() => tradeRatios(view, me), [view, me]);
  const others = view.players.filter((p) => p.id !== me);
  const counter = draft.counterTo ? view.trades.find((t) => t.id === draft.counterTo) : undefined;
  const { give, get, tab } = draft;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  const head = (
    <div className="bench__head">
      {counter ? (
        <h2 className="bench__title">
          <CornerUpLeft size={16} /> Counter {playerById(view, counter.from)?.name}&rsquo;s offer
        </h2>
      ) : (
        <Segmented
          label="Trade with"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'players', label: <span className="seg-ico"><Users size={15} /> Players</span>, disabled: !canOffer },
            { value: 'bank', label: <span className="seg-ico"><Landmark size={15} /> Bank &amp; harbours</span>, disabled: !canBank },
          ]}
        />
      )}
      <button type="button" className="btn btn--ghost btn--icon btn--sm bench__close" onClick={onClose} aria-label="Close trade">
        <X size={18} />
      </button>
    </div>
  );

  let body: ReactNode;
  if (tab === 'bank') {
    const credits = RESOURCES.reduce((s, r) => s + Math.floor(give[r] / ratios[r]), 0);
    const getN = totalCards(get);
    const ok = credits > 0 && getN === credits && RESOURCES.every((r) => give[r] % ratios[r] === 0);
    const bankLeft = (r: Resource) => (view.bank ? view.bank[r] - get[r] : Infinity);
    body = (
      <>
        <div className="bench__row">
          <div className="bench__label">
            <span>You give</span>
            <span className="bench__hint">best rate for each card</span>
          </div>
          <div className="rchips" role="group" aria-label="Give to the bank">
            {RESOURCES.map((r) => (
              <RChip
                key={r}
                r={r}
                n={give[r]}
                verb="Give to the bank:"
                sub={<span className={`rate rate--${ratios[r]}`}>{ratios[r]}:1</span>}
                disabled={hand[r] - give[r] < ratios[r]}
                onAdd={() => setDraft({ ...draft, give: add(give, r, ratios[r]), get: cleared(get, r) })}
                onRemove={() => setDraft({ ...draft, give: add(give, r, -ratios[r]) })}
              />
            ))}
          </div>
        </div>
        <div className="bench__row">
          <div className="bench__label">
            <span>You get</span>
            <span className="bench__hint">{!credits ? 'give something first' : getN < credits ? `pick ${credits - getN}` : 'ready'}</span>
          </div>
          <div className="rchips" role="group" aria-label="Take from the bank">
            {RESOURCES.map((r) => (
              <RChip
                key={r}
                r={r}
                n={get[r]}
                verb="Take from the bank:"
                sub={view.bank ? <span className="muted">{bankLeft(r)} left</span> : null}
                disabled={give[r] > 0 || getN >= credits || bankLeft(r) <= 0}
                onAdd={() => setDraft({ ...draft, get: add(get, r, 1) })}
                onRemove={() => setDraft({ ...draft, get: add(get, r, -1) })}
              />
            ))}
          </div>
        </div>
        <button
          type="button"
          className="btn btn--primary btn--block bench__send"
          disabled={!ok || busy}
          aria-label="Trade with the bank"
          onClick={() => {
            act({ type: 'bankTrade', give, get });
            setDraft({ ...draft, give: emptyCounts(), get: emptyCounts() });
          }}
        >
          {busy ? <Spinner /> : <Landmark size={18} />}
          {ok ? (
            <>
              Trade <Tokens counts={give} size={18} /> <ArrowRight size={16} /> <Tokens counts={get} size={18} />
            </>
          ) : (
            'Trade with the bank'
          )}
        </button>
      </>
    );
  } else {
    const to = counter ? [counter.from] : draft.to;
    const ok = totalCards(give) > 0 && totalCards(get) > 0 && canAfford(hand, give) && to.length > 0;
    const allTo = to.length === others.length;
    const toName = to.length === 1 ? playerById(view, to[0])?.name : null;
    const sendLabel = counter ? 'Send counter-offer' : allTo && others.length > 1 ? 'Offer to everyone' : toName ? `Offer to ${toName}` : `Offer to ${to.length} players`;
    body = (
      <>
        <div className="bench__row">
          <div className="bench__label">
            <span>You give</span>
            <span className="bench__hint">tap here or your cards</span>
          </div>
          <div className="rchips" role="group" aria-label="Offer">
            {RESOURCES.map((r) => (
              <RChip
                key={r}
                r={r}
                n={give[r]}
                verb="Offer:"
                sub={<span className="muted">{hand[r] - give[r]} left</span>}
                disabled={hand[r] - give[r] <= 0}
                onAdd={() => setDraft({ ...draft, give: add(give, r, 1), get: cleared(get, r) })}
                onRemove={() => setDraft({ ...draft, give: add(give, r, -1) })}
              />
            ))}
          </div>
        </div>
        <div className="bench__row">
          <div className="bench__label">
            <span>You want</span>
          </div>
          <div className="rchips" role="group" aria-label="Ask for">
            {RESOURCES.map((r) => (
              <RChip
                key={r}
                r={r}
                n={get[r]}
                verb="Ask for:"
                sub={null}
                disabled={false}
                onAdd={() => setDraft({ ...draft, get: add(get, r, 1), give: cleared(give, r) })}
                onRemove={() => setDraft({ ...draft, get: add(get, r, -1) })}
              />
            ))}
          </div>
        </div>
        {!counter && others.length > 1 && (
          <div className="bench__to" role="group" aria-label="Send to">
            <span className="bench__tolabel">To</span>
            {others.map((p) => {
              const on = draft.to.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`tochip ${on ? 'is-on' : ''}`}
                  aria-pressed={on}
                  aria-label={`Send to ${p.name}`}
                  onClick={() => setDraft({ ...draft, to: on ? draft.to.filter((x) => x !== p.id) : [...draft.to, p.id] })}
                  style={{ ['--pc' as string]: `var(--pc-${p.color})` }}
                >
                  <Avatar name={p.name} color={p.color} size={22} />
                  <span>{p.name}</span>
                  {on && <Check size={13} strokeWidth={3} />}
                </button>
              );
            })}
          </div>
        )}
        <button
          type="button"
          className="btn btn--primary btn--block bench__send"
          disabled={!ok || busy}
          aria-label={sendLabel}
          onClick={() => {
            const rush = view.settings.mode === 'rush';
            act({ type: 'offerTrade', give, get, to: counter ? undefined : allTo && !rush ? undefined : to, counterTo: draft.counterTo });
            onClose();
          }}
        >
          {busy ? <Spinner /> : counter ? <CornerUpLeft size={18} /> : <ArrowLeftRight size={18} />}
          {ok ? (
            <span className="bench__sendtxt">
              <span>{sendLabel}</span>
              <span className="bench__sendsum">
                <Tokens counts={give} size={16} /> for <Tokens counts={get} size={16} />
              </span>
            </span>
          ) : (
            <span>{totalCards(give) ? 'Now pick what you want' : 'Pick what you give'}</span>
          )}
        </button>
      </>
    );
  }

  return (
    <motion.div
      ref={ref}
      className="bench"
      role="dialog"
      aria-modal="false"
      aria-label={counter ? 'Counter-offer' : 'Trade'}
      tabIndex={-1}
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24, transition: { duration: 0.14 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 38 }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {head}
      {counter && (
        <p className="bench__orig">
          {playerById(view, counter.from)?.name} offered <Tokens counts={counter.give} size={18} /> for <Tokens counts={counter.get} size={18} />. Change it and send it back.
        </p>
      )}
      {body}
    </motion.div>
  );
}

// ── Offer cards ─────────────────────────────────────────────────────────

type Resp = 'pending' | 'accepted' | 'declined';
const respOf = (o: TradeOffer, pid: PlayerId): Resp => o.responses[pid] ?? 'pending';

function StatusPill({ s, countered }: { s: Resp; countered?: boolean }) {
  if (countered && s !== 'accepted') return <span className="spill spill--counter">Countered</span>;
  if (s === 'accepted')
    return (
      <span className="spill spill--yes">
        <Check size={13} strokeWidth={3} /> Accepted
      </span>
    );
  if (s === 'declined')
    return (
      <span className="spill spill--no">
        <X size={13} strokeWidth={3} /> Declined
      </span>
    );
  return (
    <span className="spill spill--wait">
      <i className="dots" aria-hidden="true">
        <b />
        <b />
        <b />
      </i>
      Thinking
    </span>
  );
}

const cardMotion = {
  layout: true,
  initial: { opacity: 0, y: 18, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, scale: 0.96, transition: { duration: 0.15 } },
  transition: { type: 'spring' as const, stiffness: 520, damping: 36 },
};

function MyOffer({ view, o, act, pendingConfirm }: { view: GameView; o: TradeOffer; act: (a: Action) => void; pendingConfirm: boolean }) {
  const rush = view.settings.mode === 'rush';
  const counters = view.trades.filter((t) => t.counterTo === o.id);
  const target = o.counterTo ? playerById(view, o.to[0]) : null;
  const accepted = o.to.filter((pid) => respOf(o, pid) === 'accepted');
  return (
    <motion.li {...cardMotion} className="tcard tcard--mine" aria-label={o.counterTo ? 'Your counter-offer' : 'Your offer'}>
      {rush && <ExpiryBar id={o.id} />}
      <div className="tcard__head">
        <span className="tcard__who">{o.counterTo ? `Your counter to ${target?.name ?? ''}` : 'Your offer'}</span>
        <span className="tcard__deal">
          <Tokens counts={o.give} /> <span className="tcard__for">for</span> <Tokens counts={o.get} />
        </span>
        <button type="button" className="btn btn--sm btn--ghost tcard__withdraw" onClick={() => act({ type: 'cancelTrade', offerId: o.id })}>
          <Undo2 size={14} /> Withdraw
        </button>
      </div>
      {o.counterTo ? (
        <p className="tcard__note">
          <Spinner size={14} /> Waiting for {target?.name} to answer
        </p>
      ) : (
        <>
          <ul className="tresp" aria-label="Responses">
            {o.to.map((pid) => {
              const p = playerById(view, pid);
              if (!p) return null;
              const s = respOf(o, pid);
              const cs = counters.filter((c) => c.from === pid);
              return (
                <li key={pid} className={`tresp__row tresp__row--${s}`} style={{ ['--pc' as string]: `var(--pc-${p.color})` }}>
                  <div className="tresp__main">
                    <Avatar name={p.name} color={p.color} size={28} dim={s === 'declined'} />
                    <span className="tresp__name">{p.name}</span>
                    <StatusPill s={s} countered={cs.length > 0} />
                    {s === 'accepted' && (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm tresp__go"
                        disabled={pendingConfirm}
                        onClick={() => act({ type: 'confirmTrade', offerId: o.id, withPlayer: pid })}
                      >
                        <ArrowLeftRight size={15} /> Trade with {p.name}
                      </button>
                    )}
                  </div>
                  {cs.map((c) => (
                    <div key={c.id} className="tresp__counter" aria-label={`Counter-offer from ${p.name}`}>
                      <span className="tresp__ctext">
                        <span className="tag">You give</span> <Tokens counts={c.get} size={18} short={shortOf(view.hand?.resources ?? null, c.get)} />
                        <span className="tag">You get</span> <Tokens counts={c.give} size={18} />
                      </span>
                      <span className="tresp__cbtns">
                        <button
                          type="button"
                          className="btn btn--sm btn--primary"
                          disabled={!canAfford(view.hand?.resources, c.get)}
                          onClick={() => act({ type: 'respondTrade', offerId: c.id, response: 'accept' })}
                        >
                          <Check size={14} /> Accept counter
                        </button>
                        <button type="button" className="btn btn--sm" aria-label={`Decline ${p.name}'s counter`} onClick={() => act({ type: 'respondTrade', offerId: c.id, response: 'decline' })}>
                          <X size={14} />
                        </button>
                      </span>
                    </div>
                  ))}
                </li>
              );
            })}
          </ul>
          {accepted.length === 0 && o.to.every((pid) => respOf(o, pid) !== 'pending') && counters.length === 0 && <p className="tcard__note">Nobody has accepted yet.</p>}
        </>
      )}
    </motion.li>
  );
}

function IncomingOffer({ view, o, act, onCounter }: { view: GameView; o: TradeOffer; act: (a: Action) => void; onCounter: (o: TradeOffer) => void }) {
  const me = view.me!;
  const hand = view.hand?.resources ?? null;
  const from = playerById(view, o.from);
  const rush = view.settings.mode === 'rush';
  const my = respOf(o, me);
  const affordable = canAfford(hand, o.get);
  const short = shortOf(hand, o.get);
  const myCounter = view.trades.find((t) => t.counterTo === o.id && t.from === me);
  const canCounter = !rush && !o.counterTo && my !== 'accepted' && !myCounter && view.players[view.currentPlayer]?.id === o.from;
  return (
    <motion.li
      {...cardMotion}
      className={`tcard tcard--in ${my === 'accepted' ? 'is-accepted' : ''}`}
      style={{ ['--pc' as string]: `var(--pc-${from?.color ?? 'white'})` }}
      aria-label={`${o.counterTo ? 'Counter-offer' : 'Offer'} from ${from?.name ?? 'someone'}`}
    >
      {rush && <ExpiryBar id={o.id} />}
      <div className="tcard__head">
        {from && <Avatar name={from.name} color={from.color} size={28} />}
        <span className="tcard__who">
          {from?.name ?? 'Someone'}
          <span className="tcard__verb">{o.counterTo ? ' counters your offer' : ' wants to trade'}</span>
        </span>
      </div>
      <div className="tdeal">
        <div className="tdeal__side tdeal__side--get">
          <span className="tag">You get</span>
          <Tokens counts={o.give} size={26} />
        </div>
        <ArrowLeftRight size={18} className="tdeal__arrow" aria-hidden="true" />
        <div className="tdeal__side tdeal__side--give">
          <span className="tag">You give</span>
          <Tokens counts={o.get} size={26} short={short} />
        </div>
      </div>
      {!affordable && my !== 'accepted' && <p className="tcard__warn">You need {dealText(short)} more</p>}
      {my === 'accepted' ? (
        <div className="tcard__btns">
          <span className="tcard__waiting">
            <Check size={16} strokeWidth={3} /> You accepted. {from?.name} picks a partner…
          </span>
          <button type="button" className="btn btn--sm" onClick={() => act({ type: 'respondTrade', offerId: o.id, response: 'decline' })}>
            Back out
          </button>
        </div>
      ) : myCounter ? (
        <div className="tcard__btns">
          <span className="tcard__waiting">You sent a counter-offer</span>
          <button type="button" className="btn btn--sm" onClick={() => act({ type: 'respondTrade', offerId: o.id, response: 'decline' })}>
            <X size={14} /> Decline
          </button>
        </div>
      ) : (
        <div className="tcard__btns">
          <button type="button" className="btn btn--primary tcard__accept" disabled={!affordable} onClick={() => act({ type: 'respondTrade', offerId: o.id, response: 'accept' })}>
            <Check size={18} strokeWidth={3} /> Accept
          </button>
          <button type="button" className="btn tcard__decline" onClick={() => act({ type: 'respondTrade', offerId: o.id, response: 'decline' })}>
            <X size={18} /> Decline
          </button>
          {canCounter && (
            <button type="button" className="btn tcard__counter" onClick={() => onCounter(o)}>
              <CornerUpLeft size={16} /> Counter
            </button>
          )}
        </div>
      )}
    </motion.li>
  );
}

// ── Activity (others' offers, declined offers, receipts) ────────────────

interface Receipt {
  key: string;
  node: ReactNode;
  mine: boolean;
}

function Name({ view, id }: { view: GameView; id: PlayerId }) {
  const p = playerById(view, id);
  if (!p) return <b>someone</b>;
  return <b className={`who who--${p.color}`}>{id === view.me ? 'You' : p.name}</b>;
}

function receiptFor(view: GameView, e: GameEvent, n: number): Receipt | null {
  const me = view.me;
  if (e.type === 'tradeCompleted') {
    const mine = e.from === me || e.to === me;
    if (mine) {
      const other = e.from === me ? e.to : e.from;
      const gave = e.from === me ? e.give : e.get;
      const got = e.from === me ? e.get : e.give;
      return {
        key: `r${n}`,
        mine: true,
        node: (
          <>
            <Check size={16} strokeWidth={3} className="treceipt__ico" />
            <span>
              Traded with <Name view={view} id={other} />: gave <Tokens counts={gave} size={18} /> got <Tokens counts={got} size={18} />
            </span>
          </>
        ),
      };
    }
    return {
      key: `r${n}`,
      mine: false,
      node: (
        <>
          <ArrowLeftRight size={14} />
          <span>
            <Name view={view} id={e.from} /> and <Name view={view} id={e.to} /> traded <Tokens counts={e.give} size={16} /> for <Tokens counts={e.get} size={16} />
          </span>
        </>
      ),
    };
  }
  if (e.type === 'bankTraded') {
    const mine = e.player === me;
    return {
      key: `r${n}`,
      mine,
      node: (
        <>
          {mine ? <Check size={16} strokeWidth={3} className="treceipt__ico" /> : <Landmark size={14} />}
          <span>
            {mine ? 'Bank trade:' : <><Name view={view} id={e.player} /> traded with the bank:</>} <Tokens counts={e.give} size={mine ? 18 : 16} /> <ArrowRight size={13} />{' '}
            <Tokens counts={e.get} size={mine ? 18 : 16} />
          </span>
        </>
      ),
    };
  }
  return null;
}

/** Offers this client closed: we remember them so "declined by all / expired" reads as feedback. */
function closedNote(view: GameView, e: GameEvent, n: number, mineIds: Set<string>): Receipt | null {
  if (e.type !== 'tradeCancelled' || !mineIds.has(e.offerId)) return null;
  if (e.reason === 'declined') return { key: `c${n}`, mine: false, node: <><X size={14} /><span>Nobody took your offer</span></> };
  if (e.reason === 'expired') return { key: `c${n}`, mine: false, node: <><X size={14} /><span>Your offer ran out of time</span></> };
  return null;
}

const RECEIPT_MS = 4200;

function useReceipts(shown: GameView): Receipt[] {
  const [list, setList] = useState<(Receipt & { at: number })[]>([]);
  const lastN = useRef<number | null>(null);
  const mineIds = useRef(new Set<string>());
  for (const t of shown.trades) if (t.from === shown.me) mineIds.current.add(t.id);
  useEffect(() => {
    const log = shown.log;
    const top = log.length ? log[log.length - 1].n : 0;
    if (lastN.current === null || top < lastN.current) {
      lastN.current = top;
      return;
    }
    const fresh: (Receipt & { at: number })[] = [];
    for (const l of log) {
      if (l.n <= lastN.current) continue;
      if (l.event.type === 'tradeOffered' && l.event.offer.from === shown.me) mineIds.current.add(l.event.offer.id);
      const r = receiptFor(shown, l.event, l.n) ?? closedNote(shown, l.event, l.n, mineIds.current);
      if (r) fresh.push({ ...r, at: Date.now() });
    }
    lastN.current = top;
    if (fresh.length) setList((xs) => [...xs, ...fresh].slice(-3));
  }, [shown]);
  useEffect(() => {
    if (!list.length) return;
    const due = Math.max(0, list[0].at + RECEIPT_MS - Date.now());
    const t = setTimeout(() => setList((xs) => xs.filter((x) => x.at + RECEIPT_MS > Date.now() + 50)), due);
    return () => clearTimeout(t);
  }, [list]);
  return list;
}

// ── The layer over the bottom of the board ───────────────────────────────

export interface TradeLayerProps {
  view: GameView;
  shown: GameView;
  act: (a: Action) => void;
  draft: ReturnType<typeof useTradeDraft>;
  busy: boolean;
  pendingConfirm: boolean;
  canBank: boolean;
  canOffer: boolean;
  compact: boolean;
}

export function TradeLayer({ view, shown, act, draft, busy, pendingConfirm, canBank, canOffer, compact }: TradeLayerProps) {
  const me = view.me;
  const receipts = useReceipts(shown);
  const onCounter = useCallback((o: TradeOffer) => draft.open({ tab: 'players', give: { ...o.get }, get: { ...o.give }, counterTo: o.id, to: [o.from] }), [draft]);

  const { mine, incoming, others, declined } = useMemo(() => {
    const mine: TradeOffer[] = [];
    const incoming: TradeOffer[] = [];
    const others: TradeOffer[] = [];
    const declined: TradeOffer[] = [];
    if (!me) return { mine, incoming, others: view.trades, declined };
    const myIds = new Set(view.trades.filter((t) => t.from === me).map((t) => t.id));
    for (const o of view.trades) {
      if (o.from === me) mine.push(o);
      else if (o.counterTo && myIds.has(o.counterTo)) continue; // shown inside my offer card
      else if (o.to.includes(me)) (respOf(o, me) === 'declined' ? declined : incoming).push(o);
      else others.push(o);
    }
    return { mine, incoming, others, declined };
  }, [view.trades, me]);

  const rush = view.settings.mode === 'rush';
  const showTicker = !(compact && draft.draft);
  const tickerItems: { key: string; node: ReactNode; action?: ReactNode }[] = [];
  if (showTicker) {
    for (const o of others.slice(-2)) {
      tickerItems.push({
        key: o.id,
        node: (
          <>
            <ArrowLeftRight size={14} />
            <span>
              <Name view={view} id={o.from} /> {o.counterTo ? 'counters' : 'offers'} {o.to.length === 1 ? <Name view={view} id={o.to[0]} /> : null} <Tokens counts={o.give} size={16} /> for <Tokens counts={o.get} size={16} />
            </span>
          </>
        ),
      });
    }
    if (!rush)
      for (const o of declined.slice(-1)) {
        tickerItems.push({
          key: o.id,
          node: (
            <>
              <X size={14} />
              <span>
                You declined <Name view={view} id={o.from} />: <Tokens counts={o.give} size={16} /> for <Tokens counts={o.get} size={16} />
              </span>
            </>
          ),
          action: (
            <button type="button" className="btn btn--sm btn--ghost tline__btn" onClick={() => act({ type: 'respondTrade', offerId: o.id, response: 'accept' })} disabled={!canAfford(view.hand?.resources, o.get)}>
              Accept after all
            </button>
          ),
        });
      }
  }

  return (
    <div className={`tlayer ${compact ? 'tlayer--compact' : ''}`}>
      <ul className="tlines" aria-label="Trade activity">
        <AnimatePresence initial={false}>
          {tickerItems.map((t) => (
            <motion.li key={t.key} className="tline" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
              {t.node}
              {t.action}
            </motion.li>
          ))}
          {receipts.map((r) => (
            <motion.li key={r.key} className={`tline ${r.mine ? 'treceipt' : ''}`} initial={{ opacity: 0, y: 10, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 520, damping: 34 }}>
              {r.node}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {me && (
        <ul className="tcards" aria-label="Trade offers" aria-live="polite">
          <AnimatePresence initial={false}>
            {mine.map((o) => (
              <MyOffer key={o.id} view={view} o={o} act={act} pendingConfirm={pendingConfirm} />
            ))}
            {incoming.filter((o) => o.id !== draft.draft?.counterTo).map((o) => (
              <IncomingOffer key={o.id} view={view} o={o} act={act} onCounter={onCounter} />
            ))}
          </AnimatePresence>
        </ul>
      )}
      <AnimatePresence>
        {draft.draft && view.hand && (
          <TradeComposer
            key={draft.draft.counterTo ?? 'bench'}
            view={view}
            draft={draft.draft}
            setDraft={draft.setDraft}
            setTab={draft.setTab}
            act={act}
            onClose={draft.close}
            busy={busy}
            canBank={canBank}
            canOffer={canOffer}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

/** Per-player status of my open (non-counter) offers, for badges on the players list. */
export function myOfferStatus(view: GameView): Record<PlayerId, Resp | 'countered'> {
  const out: Record<PlayerId, Resp | 'countered'> = {};
  const me = view.me;
  if (!me) return out;
  const rank = { declined: 0, pending: 1, countered: 2, accepted: 3 } as const;
  for (const o of view.trades) {
    if (o.from !== me || o.counterTo) continue;
    for (const pid of o.to) {
      let s: Resp | 'countered' = respOf(o, pid);
      if (s !== 'accepted' && view.trades.some((t) => t.counterTo === o.id && t.from === pid)) s = 'countered';
      if (out[pid] === undefined || rank[s] > rank[out[pid]]) out[pid] = s;
    }
  }
  return out;
}

export function OfferBadge({ s }: { s: Resp | 'countered' }) {
  const label = s === 'accepted' ? 'accepted your offer' : s === 'declined' ? 'declined your offer' : s === 'countered' ? 'countered your offer' : 'is thinking about your offer';
  return (
    <span className={`obadge obadge--${s}`} title={label} aria-label={label}>
      {s === 'accepted' ? <Check size={11} strokeWidth={3.5} /> : s === 'declined' ? <X size={11} strokeWidth={3.5} /> : s === 'countered' ? <CornerUpLeft size={11} strokeWidth={3} /> : <i className="dots" aria-hidden="true"><b /><b /><b /></i>}
    </span>
  );
}
