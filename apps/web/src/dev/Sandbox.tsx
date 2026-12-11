// Dev-only hot-seat sandbox: the real engine running in this tab. You control
// every seat; the switcher (or auto-follow) picks whose eyes you see through.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FastForward, RefreshCw, Eye } from 'lucide-react';
import type { Action, ActionType, ChatMessage, GameEvent, GameMode, GameState, GameView, MapLayout, PlayerColor, PlayerId, SystemAction } from '../game/types';
import { applyAction, applySystem, autoAction, createGame, defaultSettings, pendingActors, playerView, redactEvent, validateSettings } from '../game/engine';
import type { GameSource } from '../game/source';
import type { FeedItem } from '../net/client';
import GameScreen from '../screens/GameScreen';
import { Avatar } from '../ui/controls';
import { toast } from '../ui/toast';

const NAMES = ['Wren', 'Tomasz', 'Ifeoma', 'Juniper', 'Kasimir', 'Odalys'];
const COLORS: PlayerColor[] = ['red', 'blue', 'orange', 'white', 'green', 'purple'];

export class LocalSource implements GameSource {
  kind = 'local' as const;
  state: GameState;
  seat: PlayerId;
  follow = true;
  private view: GameView;
  private chatLog: ChatMessage[] = [{ id: 'c0', from: 'system', name: '', text: 'Sandbox: you control every seat.', at: Date.now() }];
  private pending: Record<number, ActionType> = {};
  private ls = new Set<() => void>();
  private feeds = new Set<(i: FeedItem) => void>();
  private rushDeadline: number | null = null;
  private tick: ReturnType<typeof setInterval> | null = null;
  private tradeTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(opts: { players: number; mode: GameMode; map: MapLayout; seed: string }) {
    const settings = validateSettings({ mode: opts.mode, map: opts.map, maxPlayers: opts.players, turnTimer: 0 }, defaultSettings(opts.mode));
    this.state = createGame({
      id: `sandbox-${opts.seed}`,
      seed: opts.seed,
      settings,
      players: Array.from({ length: opts.players }, (_, i) => ({ id: `p${i}`, name: NAMES[i], color: COLORS[i] })),
    });
    this.seat = this.state.players[0].id;
    this.view = this.makeView();
    this.tick = setInterval(() => this.onTick(), 200);
  }

  dispose() {
    if (this.tick) clearInterval(this.tick);
    this.tradeTimers.forEach((t) => clearTimeout(t));
  }

  private makeView(): GameView {
    const v = playerView(this.state, this.seat);
    const rushPaused = !!this.state.rush?.robber || Object.keys(this.state.pendingDiscards).length > 0;
    if (this.state.phase === 'rush' && !rushPaused) {
      if (!this.rushDeadline) this.rushDeadline = Date.now() + this.state.settings.rushDiceInterval * 1000;
    } else this.rushDeadline = null;
    return { ...v, deadline: this.rushDeadline };
  }

  subscribe = (l: () => void) => {
    this.ls.add(l);
    return () => {
      this.ls.delete(l);
    };
  };
  private emit() {
    this.ls.forEach((l) => l());
  }
  getView = () => this.view;
  getChat = () => this.chatLog;
  getPending = () => this.pending;
  onFeed = (l: (i: FeedItem) => void) => {
    this.feeds.add(l);
    return () => {
      this.feeds.delete(l);
    };
  };

  private publish(events: GameEvent[], viewer: PlayerId) {
    if (this.follow) {
      const waiting = pendingActors(this.state);
      if (waiting.length && !waiting.includes(this.seat)) this.seat = waiting[0];
    }
    if (events.length) {
      const red = events.map((e) => redactEvent(e, viewer));
      this.feeds.forEach((f) => f({ kind: 'events', events: red }));
    }
    this.view = this.makeView();
    this.emit();
    this.feeds.forEach((f) => f({ kind: 'view', view: this.view }));
    this.scheduleTradeExpiry(events);
  }

  private scheduleTradeExpiry(events: GameEvent[]) {
    if (this.state.settings.mode !== 'rush') return;
    for (const e of events) {
      if (e.type === 'tradeOffered' && !this.tradeTimers.has(e.offer.id)) {
        const id = e.offer.id;
        this.tradeTimers.set(
          id,
          setTimeout(() => {
            this.tradeTimers.delete(id);
            if (this.state.trades.some((t) => t.id === id)) this.system({ type: 'expireTrade', offerId: id });
          }, 10000),
        );
      }
    }
  }

  private system(a: SystemAction) {
    const r = applySystem(this.state, a);
    if (!r.ok) return;
    this.state = r.state;
    this.publish(r.events, this.seat);
  }

  private onTick() {
    if (this.state.phase !== 'rush' || !this.rushDeadline) return;
    if (Date.now() >= this.rushDeadline) {
      this.rushDeadline = null;
      this.system({ type: 'rushRoll' });
    }
  }

  act = (action: Action) => {
    const seq = Date.now();
    const actor = this.seat;
    const r = applyAction(this.state, actor, action);
    if (!r.ok) {
      toast.error(r.error ?? 'Not allowed');
      return seq;
    }
    this.state = r.state;
    this.publish(r.events, actor);
    // rush: everyone connected voted → roll now
    if (action.type === 'voteRoll' && this.state.rush && this.state.phase === 'rush') {
      const connected = this.state.players.filter((p) => p.connected).length;
      if (this.state.rush.votes.length >= connected) {
        this.rushDeadline = null;
        this.system({ type: 'rushRoll' });
      }
    }
    return seq;
  };

  /** Let the engine play one step for whoever the game waits on. */
  autoStep() {
    const who = pendingActors(this.state);
    const pid = who.includes(this.seat) ? this.seat : who[0];
    if (!pid) {
      if (this.state.phase === 'rush') this.system({ type: 'rushRoll' });
      return;
    }
    const a = autoAction(this.state, pid);
    if (!a) return;
    const r = applyAction(this.state, pid, a);
    if (!r.ok) {
      toast.error(r.error ?? 'Auto step failed');
      return;
    }
    this.state = r.state;
    this.publish(r.events, this.seat);
  }

  /** Test hook (dev only): replace the whole state, e.g. to hand out cards. */
  debugSetState(next: GameState) {
    this.state = next;
    this.publish([], this.seat);
  }

  setSeat(id: PlayerId) {
    this.seat = id;
    this.view = this.makeView();
    this.emit();
    this.feeds.forEach((f) => f({ kind: 'view', view: this.view }));
  }

  chat = (text: string) => {
    const p = this.state.players.find((x) => x.id === this.seat);
    this.chatLog = [...this.chatLog, { id: String(Date.now()), from: this.seat, name: p?.name ?? '?', text, at: Date.now() }];
    this.emit();
  };
  isHost = () => true;
  rematch = () => {};
  leave = () => {};
  roomCode = () => 'LOCAL';
}

function SeatSwitcher({ src }: { src: LocalSource }) {
  const [, force] = useState(0);
  useEffect(() => src.subscribe(() => force((x) => x + 1)), [src]);
  const waiting = pendingActors(src.state);
  return (
    <div className="seatswitch" role="group" aria-label="View as player">
      <Eye size={14} className="muted" aria-hidden="true" />
      {src.state.players.map((p) => (
        <button
          key={p.id}
          type="button"
          className={`seatswitch__btn ${src.seat === p.id ? 'is-on' : ''} ${waiting.includes(p.id) ? 'is-waiting' : ''}`}
          onClick={() => {
            src.follow = false;
            src.setSeat(p.id);
            force((x) => x + 1);
          }}
          aria-pressed={src.seat === p.id}
          aria-label={`View as ${p.name}${waiting.includes(p.id) ? ' (their move)' : ''}`}
          title={p.name}
        >
          <Avatar name={p.name} color={p.color} size={24} />
        </button>
      ))}
      <button
        type="button"
        className={`btn btn--sm ${src.follow ? 'btn--ink' : 'btn--ghost'}`}
        aria-pressed={src.follow}
        onClick={() => {
          src.follow = !src.follow;
          if (src.follow) {
            const w = pendingActors(src.state);
            if (w.length) src.setSeat(w[0]);
          }
          force((x) => x + 1);
        }}
        title="Follow whoever needs to act"
      >
        Auto
      </button>
      <button type="button" className="btn btn--sm btn--ghost btn--icon" onClick={() => src.autoStep()} aria-label="Let the engine make one move" title="Engine plays one move">
        <FastForward size={16} />
      </button>
    </div>
  );
}

export default function Sandbox() {
  const [q] = useSearchParams();
  const navigate = useNavigate();
  const mode = (q.get('mode') === 'rush' ? 'rush' : 'classic') as GameMode;
  const map: MapLayout = mode === 'rush' ? 'base' : q.get('map') === 'extended' ? 'extended' : 'base';
  const players = Math.min(map === 'extended' ? 6 : 4, Math.max(map === 'extended' ? 5 : 2, Number(q.get('players') ?? (map === 'extended' ? 5 : 4)) || 4));
  const [seed, setSeed] = useState(() => q.get('seed') ?? String(Math.floor(Math.random() * 1e6)));
  const src = useMemo(() => new LocalSource({ players, mode, map, seed }), [players, mode, map, seed]);
  useEffect(() => () => src.dispose(), [src]);
  useEffect(() => {
    // e2e hook: lets Playwright specs reach rare states (dev cards, long roads) fast
    (window as unknown as { __sandbox?: LocalSource }).__sandbox = src;
  }, [src]);
  return (
    <GameScreen
      key={seed}
      source={src}
      onLeave={() => navigate('/')}
      extraTop={
        <>
          <SeatSwitcher src={src} />
          <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="New sandbox game" title="New game" onClick={() => setSeed(String(Math.floor(Math.random() * 1e6)))}>
            <RefreshCw size={16} />
          </button>
        </>
      }
    />
  );
}
