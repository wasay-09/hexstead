// Plays `events` batches as animations over the last committed view, then
// commits the snapshot that follows. The snapshot is always the truth: when
// newer messages arrive mid-animation everything fast-forwards.
import type { GameEvent, GameView, PlayerId, Resource, ResourceCounts } from '../game/types';
import { RESOURCES } from '../game/types';
import { anchors, fx, type FlightFace, type Pt } from './fx';
import type { FeedItem } from '../net/client';
import { DEV_LABEL, ROAD_LABEL, ARMY_LABEL } from '../game/labels';

const FLIGHT_MS = 620;
const STAGGER = 70;
const MAX_FLIGHTS_PER_BATCH = 24;
export const DICE_LAND_MS = 1000;

export function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type Listener = (v: GameView | null) => void;

/** A timer auto-move. The server sends these in `events` but they never reach view.log,
 *  so the client keeps them and merges them into the log after entry `afterN`. */
export interface AutoLogEntry {
  key: string;
  afterN: number;
  event: Extract<GameEvent, { type: 'autoAction' }>;
}

const lastLogN = (v: GameView | null) => (v && v.log.length ? v.log[v.log.length - 1].n : 0);

export class Director {
  shown: GameView | null = null;
  private q: FeedItem[] = [];
  private running = false;
  private hurry = false;
  private wake: (() => void) | null = null;
  private listeners = new Set<Listener>();
  private lastSum = 0;
  /** true while playing the batch that ends the game: no banners over the game-over card */
  private ending = false;
  autoLog: AutoLogEntry[] = [];
  private autoListeners = new Set<() => void>();
  private latestN = 0;
  private autoSeq = 0;

  subscribeAuto = (l: () => void) => {
    this.autoListeners.add(l);
    return () => {
      this.autoListeners.delete(l);
    };
  };

  private noteArrival(item: FeedItem) {
    if (item.kind === 'view') {
      this.latestN = Math.max(this.latestN, lastLogN(item.view));
      return;
    }
    const autos = item.events.filter((e): e is AutoLogEntry['event'] => e.type === 'autoAction');
    if (!autos.length) return;
    const next = [...this.autoLog];
    for (const event of autos) {
      const prev = next[next.length - 1];
      if (prev && prev.afterN === this.latestN && prev.event.player === event.player && prev.event.action === event.action) continue;
      next.push({ key: `auto${++this.autoSeq}`, afterN: this.latestN, event });
    }
    this.autoLog = next.slice(-60);
    this.autoListeners.forEach((l) => l());
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }

  push(item: FeedItem) {
    this.noteArrival(item);
    this.q.push(item);
    // something newer is queued behind the batch we're playing: hurry up
    if (this.running && this.q.length > 1) this.speedUp();
    void this.pump();
  }

  reset(view: GameView | null) {
    this.latestN = Math.max(this.latestN, lastLogN(view));
    this.q = [];
    if (this.running) this.speedUp();
    else fx.clearMotion();
    this.commit(view);
  }

  private speedUp() {
    this.hurry = true;
    fx.clearMotion();
    this.wake?.();
  }

  private commit(view: GameView | null) {
    this.shown = view;
    fx.robber(null);
    fx.endRoll();
    this.listeners.forEach((l) => l(view));
  }

  private wait(ms: number) {
    if (this.hurry || ms <= 0) return Promise.resolve();
    return new Promise<void>((res) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        res();
      }
      this.wake = done;
    });
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.q.length) {
        const item = this.q.shift()!;
        if (item.kind === 'view') {
          this.commit(item.view);
          continue;
        }
        const base = this.shown;
        this.ending = item.events.some((e) => e.type === 'gameOver');
        const instant = !base || reducedMotion() || this.hurry || this.q.some((i) => i.kind === 'events');
        for (const e of item.events) {
          if (instant || this.hurry) {
            this.instant(e, base);
            continue;
          }
          await this.play(e, base!);
        }
      }
    } finally {
      this.ending = false;
      this.hurry = false;
      this.wake = null;
      this.running = false;
    }
  }

  // ── what happens without motion (reduced motion / fast-forward) ──
  private instant(e: GameEvent, view: GameView | null) {
    if (!view) return;
    const me = view.me;
    if (e.type === 'turnStarted' && e.player === me && view.settings.mode === 'classic') this.banner('Your turn', 'me', undefined, 1200);
    if (e.type === 'robberTurn' && e.player === me) this.banner('Move the bandit', 'me', undefined, 1400);
    if (e.type === 'autoAction' && e.player === me) this.timesUp();
  }

  private banner(...args: Parameters<typeof fx.banner>) {
    if (this.ending || this.shown?.phase === 'gameOver') return;
    fx.banner(...args);
  }

  /** One "time's up" banner per timeout, even when the server made several moves. */
  private lastTimesUp = 0;
  private timesUp() {
    const now = Date.now();
    if (now - this.lastTimesUp < 2500) return;
    this.lastTimesUp = now;
    this.banner("Time's up", 'warn', 'The game moved for you', 1600);
  }

  // ── anchors ──
  private playerPt(view: GameView, id: PlayerId, resource?: Resource): Pt {
    if (id === view.me) {
      return (resource && anchors.center(`hand:${resource}`)) || anchors.center('hand') || anchors.center(`player:${id}`) || anchors.screenCenter();
    }
    return anchors.center(`player:${id}`) || anchors.center('players') || { x: window.innerWidth / 2, y: -40 };
  }
  private bankPt(): Pt {
    return anchors.center('bank') || anchors.center('board') || anchors.screenCenter();
  }
  private deckPt(): Pt {
    return anchors.center('deck') || this.bankPt();
  }
  private tilePt(id: number): Pt {
    return anchors.tile(id) || anchors.center('board') || anchors.screenCenter();
  }

  private fly(list: { from: Pt; to: Pt; face: FlightFace }[], startDelay = 0): number {
    const capped = list.slice(0, MAX_FLIGHTS_PER_BATCH);
    const stagger = capped.length > 10 ? 40 : STAGGER;
    fx.addFlights(
      capped.map((f, i) => {
        const dist = Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y);
        return { ...f, delay: startDelay + i * stagger, duration: FLIGHT_MS + Math.min(220, dist * 0.18), lift: Math.min(140, 40 + dist * 0.18) };
      }),
    );
    if (!capped.length) return 0;
    const last = capped.length - 1;
    return startDelay + last * stagger + FLIGHT_MS + 200;
  }

  private expand(c: ResourceCounts | null, n: number): (Resource | null)[] {
    if (!c) return Array.from({ length: Math.min(n, 6) }, () => null);
    const out: Resource[] = [];
    for (const r of RESOURCES) for (let i = 0; i < Math.min(c[r], 4); i++) out.push(r);
    return out;
  }

  private async play(e: GameEvent, view: GameView) {
    const me = view.me;
    const name = (id: PlayerId) => (id === me ? 'You' : view.players.find((p) => p.id === id)?.name ?? 'Someone');
    switch (e.type) {
      case 'diceRolled': {
        this.lastSum = e.dice[0] + e.dice[1];
        fx.roll(e.dice);
        // second die lands at 70 + 820 ms; give the result a beat before anything reacts to it
        await this.wait(DICE_LAND_MS);
        return;
      }
      case 'resourcesProduced': {
        const tiles = [
          ...new Set([
            ...e.payouts.map((p) => p.tile),
            ...view.board.tiles.filter((t) => t.number === this.lastSum && !e.blocked.includes(t.id)).map((t) => t.id),
          ]),
        ];
        fx.glow(tiles, e.blocked, 1500);
        const flights: { from: Pt; to: Pt; face: FlightFace }[] = [];
        for (const p of e.payouts) {
          for (let i = 0; i < Math.min(p.count, 3); i++) flights.push({ from: this.tilePt(p.tile), to: this.playerPt(view, p.player, p.resource), face: { kind: 'res', resource: p.resource } });
        }
        if (e.shortages.length) this.banner('The bank ran short', 'warn', undefined, 1600);
        const ms = this.fly(flights, 260);
        await this.wait(Math.max(ms, e.blocked.length ? 700 : 0));
        return;
      }
      case 'setupResources': {
        const flights = e.payouts.flatMap((p) =>
          Array.from({ length: Math.min(p.count, 3) }, () => ({ from: this.tilePt(p.tile), to: this.playerPt(view, e.player, p.resource), face: { kind: 'res', resource: p.resource } as FlightFace })),
        );
        await this.wait(this.fly(flights, 250));
        return;
      }
      case 'discarded': {
        const cards = this.expand(e.resources, e.count);
        const flights = cards.map((r) => ({ from: this.playerPt(view, e.player, r ?? undefined), to: this.bankPt(), face: r ? ({ kind: 'res', resource: r } as FlightFace) : ({ kind: 'back' } as FlightFace) }));
        await this.wait(Math.min(this.fly(flights), 1100));
        return;
      }
      case 'robberMoved': {
        fx.robber(e.tile);
        await this.wait(620);
        return;
      }
      case 'stolen': {
        const face: FlightFace = e.resource ? { kind: 'res', resource: e.resource } : { kind: 'back' };
        await this.wait(this.fly([{ from: this.playerPt(view, e.victim, e.resource ?? undefined), to: this.playerPt(view, e.thief, e.resource ?? undefined), face }]));
        return;
      }
      case 'devCardBought': {
        const face: FlightFace = e.player === me && e.card ? { kind: 'dev', card: e.card } : { kind: 'devBack' };
        const to = e.player === me ? anchors.center('devhand') || this.playerPt(view, e.player) : this.playerPt(view, e.player);
        await this.wait(this.fly([{ from: this.deckPt(), to, face }]));
        return;
      }
      case 'devCardPlayed': {
        fx.devShow(e.card, e.player, e.player === me, 1500);
        await this.wait(950);
        return;
      }
      case 'yearOfPlenty': {
        const flights = e.resources.map((r) => ({ from: this.bankPt(), to: this.playerPt(view, e.player, r), face: { kind: 'res', resource: r } as FlightFace }));
        await this.wait(this.fly(flights));
        return;
      }
      case 'monopoly': {
        const flights: { from: Pt; to: Pt; face: FlightFace }[] = [];
        for (const [victim, n] of Object.entries(e.taken)) {
          for (let i = 0; i < Math.min(n, 4); i++) flights.push({ from: this.playerPt(view, victim, e.resource), to: this.playerPt(view, e.player, e.resource), face: { kind: 'res', resource: e.resource } });
        }
        if (!flights.length) this.banner('Nobody had any', 'info', undefined, 1200);
        await this.wait(this.fly(flights));
        return;
      }
      case 'bankTraded': {
        const give = this.expand(e.give, 0).map((r) => ({ from: this.playerPt(view, e.player, r ?? undefined), to: this.bankPt(), face: { kind: 'res', resource: r! } as FlightFace }));
        const get = this.expand(e.get, 0).map((r) => ({ from: this.bankPt(), to: this.playerPt(view, e.player, r ?? undefined), face: { kind: 'res', resource: r! } as FlightFace }));
        const a = this.fly(give);
        const b = this.fly(get, 280);
        await this.wait(Math.max(a, b));
        return;
      }
      case 'tradeCompleted': {
        const give = this.expand(e.give, 0).map((r) => ({ from: this.playerPt(view, e.from, r ?? undefined), to: this.playerPt(view, e.to, r ?? undefined), face: { kind: 'res', resource: r! } as FlightFace }));
        const get = this.expand(e.get, 0).map((r) => ({ from: this.playerPt(view, e.to, r ?? undefined), to: this.playerPt(view, e.from, r ?? undefined), face: { kind: 'res', resource: r! } as FlightFace }));
        const a = this.fly(give);
        const b = this.fly(get, 120);
        await this.wait(Math.max(a, b));
        return;
      }
      case 'longestRoad':
      case 'largestArmy': {
        if (!e.player) return;
        const kind = e.type === 'longestRoad' ? 'road' : 'army';
        const prev = view.players.find((p) => (kind === 'road' ? p.hasLongestRoad : p.hasLargestArmy));
        if (prev?.id === e.player) return;
        const from = prev ? this.playerPt(view, prev.id) : anchors.center('board') || anchors.screenCenter();
        const to = anchors.center(`player:${e.player}`) || this.playerPt(view, e.player);
        fx.badge(kind, from, to);
        this.banner(`${name(e.player)} ${e.player === me ? 'take' : 'takes'} the ${kind === 'road' ? ROAD_LABEL : ARMY_LABEL}`, e.player === me ? 'me' : 'info', undefined, 1700);
        return;
      }
      case 'turnStarted': {
        if (view.settings.mode !== 'classic') return;
        if (e.player === me) this.banner('Your turn', 'me', undefined, 1300);
        return;
      }
      case 'specialBuildStarted': {
        this.banner(e.player === me ? 'Your build break' : `Build break: ${name(e.player)}`, e.player === me ? 'me' : 'info', 'Build or buy, then finish', 1600);
        return;
      }
      case 'robberTurn': {
        if (e.player === me) this.banner('Move the bandit', 'me', e.reason === 'knight' ? DEV_LABEL.knight : 'A seven was rolled', 1500);
        return;
      }
      case 'autoAction':
        // the server's timer acted for this player; the log never shows it (server-only event)
        if (e.player === me) this.timesUp();
        return;
      case 'friendlyRobberNoTiles':
        this.banner('The bandit stays put', 'info', 'No tile is open to it', 1500);
        return;
      case 'discardRequired':
        if (me && e.players[me]) this.banner(`Discard ${e.players[me]}`, 'warn', 'You hold too many cards', 1400);
        return;
      default:
        return;
    }
  }
}
