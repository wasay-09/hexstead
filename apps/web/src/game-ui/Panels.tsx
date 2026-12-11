import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Send, Zap, Lock } from 'lucide-react';
import type { ChatMessage, GameEvent, GameView, PlayerColor } from '../game/types';
import type { AutoLogEntry } from '../anim/director';
import { RESOURCES } from '../game/types';
import { ResIcon, CardBack } from '../ui/art';
import { anchors } from '../anim/fx';
import { describe } from '../game/log';
import { RESOURCE_LABEL } from '../game/labels';
import { Avatar, Segmented } from '../ui/controls';
import { useNow } from '../game/source';

const NO_EXTRA: AutoLogEntry[] = [];

export function BankPanel({ view, compact }: { view: GameView; compact?: boolean }) {
  return (
    <div className={`bank ${compact ? 'bank--compact' : ''}`} aria-label="Bank">
      <div className="bank__res" ref={anchors.ref('bank')}>
        {RESOURCES.map((r) => (
          <span key={r} className="bank__item" title={RESOURCE_LABEL[r]}>
            <ResIcon resource={r} size={compact ? 16 : 20} />
            <span className="num">{view.bank ? view.bank[r] : '?'}</span>
          </span>
        ))}
        {!view.bank && (
          <span className="bank__hidden" title="Bank counts are hidden in this room">
            <EyeOff size={14} />
          </span>
        )}
      </div>
      <span className="bank__deck" ref={anchors.ref('deck')} title="Development cards left" aria-label={`${view.devDeckCount} development cards left`}>
        <CardBack kind="dev" className="bank__deckart" />
        <span className="num">{view.devDeckCount}</span>
      </span>
    </div>
  );
}

export function LogList({ view, extra = NO_EXTRA }: { view: GameView; extra?: AutoLogEntry[] }) {
  const ref = useRef<HTMLOListElement>(null);
  const lines = useMemo(() => {
    const log = view.log.slice(-120);
    const first = log.length ? log[0].n : 0;
    // client-side timer auto-moves go in by arrival order: right after the entry that was last when they came in
    const extras = extra.filter((x) => x.afterN >= first - 1);
    const out: { key: string; event: GameEvent }[] = [];
    let i = 0;
    for (const l of log) {
      while (i < extras.length && extras[i].afterN < l.n) out.push({ key: extras[i].key, event: extras[i++].event });
      out.push({ key: `n${l.n}`, event: l.event });
    }
    while (i < extras.length) out.push({ key: extras[i].key, event: extras[i++].event });
    return out.map((l) => ({ key: l.key, node: describe(view, l.event), type: l.event.type })).filter((l) => l.node !== null);
  }, [view, extra]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <ol className="log" ref={ref} aria-label="Game log" aria-live="polite">
      {lines.length === 0 && <li className="log__empty">Nothing has happened yet.</li>}
      {lines.map((l) => (
        <li key={l.key} className={`log__line log__line--${l.type}`}>
          {l.node}
        </li>
      ))}
    </ol>
  );
}

export function ChatBox({ chat, send, colorOf }: { chat: ChatMessage[]; send: (t: string) => void; colorOf?: (id: string) => PlayerColor | undefined }) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length]);
  return (
    <div className="chat">
      <ol className="chat__list" ref={ref} aria-label="Chat messages" aria-live="polite">
        {chat.length === 0 && <li className="log__empty">Say hello to the table.</li>}
        {chat.map((m) => {
          const c = colorOf?.(m.from);
          return (
            <li key={m.id} className={`chat__msg ${m.from === 'system' ? 'chat__msg--system' : ''}`}>
              {m.from !== 'system' && <b className={c ? `who who--${c}` : undefined}>{m.name}</b>} <span>{m.text}</span>
            </li>
          );
        })}
      </ol>
      <form
        className="chat__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          send(text);
          setText('');
        }}
      >
        <input className="input chat__input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Message" maxLength={300} aria-label="Chat message" enterKeyHint="send" />
        <button type="submit" className="btn btn--ink btn--icon" aria-label="Send" disabled={!text.trim()}>
          <Send size={18} />
        </button>
      </form>
    </div>
  );
}

export function LogChat({ view, chat, send, unread, extra }: { view: GameView; chat: ChatMessage[]; send: (t: string) => void; unread?: number; extra?: AutoLogEntry[] }) {
  const [tab, setTab] = useState<'log' | 'chat'>('log');
  return (
    <div className="logchat">
      <Segmented
        label="Show"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'log', label: 'Log' },
          { value: 'chat', label: <>Chat{unread && tab !== 'chat' ? <span className="unread">{unread}</span> : null}</> },
        ]}
      />
      {tab === 'log' ? <LogList view={view} extra={extra} /> : <ChatBox chat={chat} send={send} colorOf={(id) => view.players.find((p) => p.id === id)?.color} />}
    </div>
  );
}

/** Rush: big countdown to the next automatic roll + who holds the bandit next. */
export function RushHud({ view }: { view: GameView }) {
  const now = useNow(100, view.phase === 'rush');
  const rush = view.rush;
  if (!rush || view.phase !== 'rush') return null;
  const discarding = Object.keys(view.pendingDiscards).length > 0;
  const paused = discarding || !!rush.robber;
  const left = view.deadline && !paused ? Math.max(0, (view.deadline - now) / 1000) : null;
  const interval = view.settings.rushDiceInterval;
  const frac = left !== null ? Math.min(1, left / interval) : 1;
  const next = view.players.find((p) => p.seat === rush.nextRobberSeat) ?? view.players[rush.nextRobberSeat];
  const R = 22;
  const C = 2 * Math.PI * R;
  return (
    <div className={`rushhud ${left !== null && left < 1.5 ? 'is-soon' : ''}`} role="timer" aria-label={left !== null ? `Next roll in ${Math.ceil(left)} seconds` : 'Dice paused'}>
      <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
        <circle cx="28" cy="28" r={R} className="rushhud__track" />
        <circle cx="28" cy="28" r={R} className="rushhud__bar" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} transform="rotate(-90 28 28)" />
      </svg>
      <span className="rushhud__num display num">{left !== null ? Math.ceil(left) : <Lock size={18} />}</span>
      <span className="rushhud__meta">
        <span className="rushhud__label">
          <Zap size={12} /> {paused ? 'Dice paused' : 'Next roll'}
        </span>
        {next && (
          <span className="rushhud__robber" title="Moves the bandit on the next seven" aria-label={`Next seven: ${next.id === view.me ? 'you move' : `${next.name} moves`} the bandit`}>
            7 → <Avatar name={next.name} color={next.color} size={16} /> <span className="rushhud__robbername">{next.id === view.me ? 'you' : next.name}</span>
          </span>
        )}
      </span>
    </div>
  );
}

export function DiscardLock({ view }: { view: GameView }) {
  const owing = Object.keys(view.pendingDiscards);
  const me = view.me;
  if (view.settings.mode !== 'rush' || !owing.length || (me && view.pendingDiscards[me])) return null;
  const names = owing.map((id) => view.players.find((p) => p.id === id)?.name ?? '?');
  return (
    <div className="lock-overlay" role="status">
      <Lock size={18} />
      <span>
        Locked while {names.join(', ')} {names.length > 1 ? 'discard' : 'discards'}
      </span>
    </div>
  );
}

export function useUnread(chat: ChatMessage[], visible: boolean): number {
  const [seen, setSeen] = useState(chat.length);
  useEffect(() => {
    if (visible) setSeen(chat.length);
  }, [visible, chat.length]);
  return Math.max(0, chat.length - seen);
}
