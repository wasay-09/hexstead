// Plays `events` batches as animations over the last committed view, then
// commits the snapshot that follows. The snapshot is always the truth: when
// newer messages arrive mid-animation everything fast-forwards.
import type { GameEvent, GameView, PlayerId, Resource, ResourceCounts } from '../game/types';
import { RESOURCES } from '../game/types';
import { anchors, fx, type FlightFace, type Pt } from './fx';
import type { FeedItem } from '../net/client';
import { DEV_LABEL, ROAD_LABEL, ARMY_LABEL } from '../game/labels';
import { sound, type SoundId } from '../sound/sound';

const FLIGHT_MS = 620;
const STAGGER = 70;
const MAX_FLIGHTS_PER_BATCH = 24;
export const DICE_LAND_MS = 1000;

export function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type Listener = (v: GameView | null) => void;

/** A flight, optionally with the pluck it makes when it lands in a hand. */
type FlightSpec = { from: Pt; to: Pt; face: FlightFace; ding?: { resource: Resource; gain: number } };
/** Most plucks one batch may schedule (a big production roll stays musical, not noisy). */
const MAX_DINGS = 8;
/** When a dropped-in piece visually lands (see `.drop` in game.css). */
const PIECE_LAND_MS = 230;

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
  /** Piece sounds held until the snapshot that draws the piece is committed. */
  private commitSfx: { id: SoundId; gain: number }[] = [];
  private startPlayed = false;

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
    this.commitSfx = [];
    if (this.running) this.speedUp();
    else fx.clearMotion();
    this.commit(view);
  }

  private speedUp() {
    this.hurry = true;
    fx.clearMotion();
    sound.cancelPending();
    this.wake?.();
  }

  private commit(view: GameView | null) {
    // a fresh game (nothing built yet): a short motif, once
    if (view && !this.startPlayed && view.phase === 'setup' && Object.keys(view.buildings).length === 0) {
      this.startPlayed = true;
      sound.play('game-start', { delay: 150 });
    } else if (view) this.startPlayed = true;
    // pieces drop in when this snapshot renders: thock as they land
    this.commitSfx.slice(0, 2).forEach((s, i) => sound.play(s.id, { gain: s.gain, delay: PIECE_LAND_MS + i * 90 }));
    this.commitSfx = [];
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
        const backlog = this.hurry || this.q.some((i) => i.kind === 'events');
        const instant = !base || reducedMotion() || backlog;
        for (const e of item.events) {
          if (instant || this.hurry) {
            // reduced motion still gets sounds; a fast-forwarded backlog stays (almost) quiet
            this.instant(e, base, backlog || this.hurry);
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
  private instant(e: GameEvent, view: GameView | null, quiet = false) {
    if (!view) return;
    const me = view.me;
    if (quiet) {
      if (e.type === 'gameOver') this.endSound(e, view);
      else if (e.type === 'turnStarted' && e.player === me && view.settings.mode === 'classic') sound.play('your-turn');
    } else this.sfx(e, view);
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

  private fly(list: FlightSpec[], startDelay = 0): number {
    const capped = list.slice(0, MAX_FLIGHTS_PER_BATCH);
    const stagger = capped.length > 10 ? 40 : STAGGER;
    let dings = 0;
    fx.addFlights(
      capped.map(({ ding, ...f }, i) => {
        const dist = Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y);
        const delay = startDelay + i * stagger;
        const duration = FLIGHT_MS + Math.min(220, dist * 0.18);
        // pluck as the card arrives (it fades in over its last ~15%)
        if (ding && dings++ < MAX_DINGS) sound.play('gain', { resource: ding.resource, gain: ding.gain, delay: delay + duration * 0.86 });
        return { ...f, delay, duration, lift: Math.min(140, 40 + dist * 0.18) };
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

  /** Cards landing in your hand pluck; everyone else's are a faint echo. */
  private ding(view: GameView, player: PlayerId, resource: Resource): FlightSpec['ding'] {
    return { resource, gain: player === view.me ? 1 : 0.16 };
  }

  private endSound(e: Extract<GameEvent, { type: 'gameOver' }>, view: GameView) {
    if (!view.me) return;
    sound.play(e.winner === view.me ? 'win' : 'lose', { delay: 250 });
  }

  /** Sounds for one event without timing (reduced motion), plus the events `play` hands over. */
  private sfx(e: GameEvent, view: GameView) {
    const me = view.me;
    const mine = (id: PlayerId) => id === me;
    switch (e.type) {
      case 'gameStarted':
        if (!this.startPlayed) {
          this.startPlayed = true;
          sound.play('game-start');
        }
        return;
      case 'built': {
        const setup = view.phase === 'setup';
        const id: SoundId = setup && e.piece === 'settlement' ? 'place' : e.piece === 'road' ? 'build-road' : e.piece === 'city' ? 'build-city' : 'build-settlement';
        this.commitSfx.push({ id, gain: mine(e.player) ? 1 : 0.6 });
        return;
      }
      case 'tradeOffered':
        if (me && e.offer.from !== me && e.offer.to.includes(me)) sound.play('trade-offer');
        return;
      case 'gameOver':
        this.endSound(e, view);
        return;
      case 'diceRolled':
        sound.play('dice');
        return;
      case 'resourcesProduced':
      case 'setupResources': {
        const got: Resource[] = [];
        if (e.type === 'resourcesProduced') e.payouts.forEach((p) => p.player === me && got.push(p.resource));
        else if (e.player === me) e.payouts.forEach((p) => got.push(p.resource));
        got.slice(0, 5).forEach((r, i) => sound.play('gain', { resource: r, delay: i * 90 }));
        return;
      }
      case 'yearOfPlenty':
        if (mine(e.player)) e.resources.forEach((r, i) => sound.play('gain', { resource: r, delay: i * 90 }));
        return;
      case 'discarded':
        sound.play('discard', { gain: mine(e.player) ? 1 : 0.35 });
        return;
      case 'robberMoved':
        sound.play('bandit');
        return;
      case 'stolen':
        sound.play('steal', { gain: mine(e.thief) || mine(e.victim) ? 1 : 0.4 });
        return;
      case 'monopoly':
        sound.play('steal', { gain: mine(e.player) ? 1 : 0.5 });
        return;
      case 'devCardBought':
        sound.play('dev-buy', { gain: mine(e.player) ? 1 : 0.45 });
        return;
      case 'devCardPlayed':
        sound.play('dev-play', { gain: mine(e.player) ? 1 : 0.7 });
        return;
      case 'bankTraded':
        sound.play('trade-done', { gain: mine(e.player) ? 1 : 0.3 });
        return;
      case 'tradeCompleted':
        sound.play('trade-done', { gain: mine(e.from) || mine(e.to) ? 1 : 0.3 });
        return;
      case 'longestRoad':
      case 'largestArmy': {
        if (!e.player) return;
        const prev = view.players.find((p) => (e.type === 'longestRoad' ? p.hasLongestRoad : p.hasLargestArmy));
        if (prev?.id !== e.player) sound.play('award', { gain: mine(e.player) ? 1 : 0.5 });
        return;
      }
      case 'turnStarted':
        if (mine(e.player) && view.settings.mode === 'classic') sound.play('your-turn');
        return;
      case 'specialBuildStarted':
        if (mine(e.player)) sound.play('your-turn');
        return;
      default:
        return;
    }
  }

  private async play(e: GameEvent, view: GameView) {
    const me = view.me;
    const name = (id: PlayerId) => (id === me ? 'You' : view.players.find((p) => p.id === id)?.name ?? 'Someone');
    switch (e.type) {
      case 'diceRolled': {
        this.lastSum = e.dice[0] + e.dice[1];
        fx.roll(e.dice);
        sound.play('dice');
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
        const flights: FlightSpec[] = [];
        for (const p of e.payouts) {
          for (let i = 0; i < Math.min(p.count, 3); i++)
            flights.push({ from: this.tilePt(p.tile), to: this.playerPt(view, p.player, p.resource), face: { kind: 'res', resource: p.resource }, ding: this.ding(view, p.player, p.resource) });
        }
        // your cards fly first, so their plucks land in step with the start of the stagger
        flights.sort((a, b) => (b.ding?.gain ?? 0) - (a.ding?.gain ?? 0));
        if (e.shortages.length) this.banner('The bank ran short', 'warn', undefined, 1600);
        const ms = this.fly(flights, 260);
        await this.wait(Math.max(ms, e.blocked.length ? 700 : 0));
        return;
      }
      case 'setupResources': {
        const flights: FlightSpec[] = e.payouts.flatMap((p) =>
          Array.from({ length: Math.min(p.count, 3) }, () => ({
            from: this.tilePt(p.tile),
            to: this.playerPt(view, e.player, p.resource),
            face: { kind: 'res', resource: p.resource } as FlightFace,
            ding: this.ding(view, e.player, p.resource),
          })),
        );
        await this.wait(this.fly(flights, 250));
        return;
      }
      case 'discarded': {
        const cards = this.expand(e.resources, e.count);
        const flights = cards.map((r) => ({ from: this.playerPt(view, e.player, r ?? undefined), to: this.bankPt(), face: r ? ({ kind: 'res', resource: r } as FlightFace) : ({ kind: 'back' } as FlightFace) }));
        sound.play('discard', { gain: e.player === me ? 1 : 0.35 });
        await this.wait(Math.min(this.fly(flights), 1100));
        return;
      }
      case 'robberMoved': {
        fx.robber(e.tile);
        // the bandit's arc lands at ~560 ms
        sound.play('bandit', { delay: 520 });
        await this.wait(620);
        return;
      }
      case 'stolen': {
        const face: FlightFace = e.resource ? { kind: 'res', resource: e.resource } : { kind: 'back' };
        sound.play('steal', { gain: e.thief === me || e.victim === me ? 1 : 0.4 });
        await this.wait(this.fly([{ from: this.playerPt(view, e.victim, e.resource ?? undefined), to: this.playerPt(view, e.thief, e.resource ?? undefined), face }]));
        return;
      }
      case 'devCardBought': {
        const face: FlightFace = e.player === me && e.card ? { kind: 'dev', card: e.card } : { kind: 'devBack' };
        const to = e.player === me ? anchors.center('devhand') || this.playerPt(view, e.player) : this.playerPt(view, e.player);
        sound.play('dev-buy', { gain: e.player === me ? 1 : 0.45 });
        await this.wait(this.fly([{ from: this.deckPt(), to, face }]));
        return;
      }
      case 'devCardPlayed': {
        fx.devShow(e.card, e.player, e.player === me, 1500);
        sound.play('dev-play', { gain: e.player === me ? 1 : 0.7 });
        await this.wait(950);
        return;
      }
      case 'yearOfPlenty': {
        const flights: FlightSpec[] = e.resources.map((r) => ({ from: this.bankPt(), to: this.playerPt(view, e.player, r), face: { kind: 'res', resource: r } as FlightFace, ding: this.ding(view, e.player, r) }));
        await this.wait(this.fly(flights));
        return;
      }
      case 'monopoly': {
        const flights: FlightSpec[] = [];
        for (const [victim, n] of Object.entries(e.taken)) {
          for (let i = 0; i < Math.min(n, 4); i++)
            flights.push({ from: this.playerPt(view, victim, e.resource), to: this.playerPt(view, e.player, e.resource), face: { kind: 'res', resource: e.resource }, ding: this.ding(view, e.player, e.resource) });
        }
        if (flights.length) sound.play('steal', { gain: e.player === me || (me != null && (e.taken[me] ?? 0) > 0) ? 1 : 0.4 });
        if (!flights.length) this.banner('Nobody had any', 'info', undefined, 1200);
        await this.wait(this.fly(flights));
        return;
      }
      case 'bankTraded': {
        const give = this.expand(e.give, 0).map((r) => ({ from: this.playerPt(view, e.player, r ?? undefined), to: this.bankPt(), face: { kind: 'res', resource: r! } as FlightFace }));
        const get = this.expand(e.get, 0).map((r) => ({ from: this.bankPt(), to: this.playerPt(view, e.player, r ?? undefined), face: { kind: 'res', resource: r! } as FlightFace }));
        sound.play('trade-done', { gain: e.player === me ? 1 : 0.3 });
        const a = this.fly(give);
        const b = this.fly(get, 280);
        await this.wait(Math.max(a, b));
        return;
      }
      case 'tradeCompleted': {
        const give = this.expand(e.give, 0).map((r) => ({ from: this.playerPt(view, e.from, r ?? undefined), to: this.playerPt(view, e.to, r ?? undefined), face: { kind: 'res', resource: r! } as FlightFace }));
        const get = this.expand(e.get, 0).map((r) => ({ from: this.playerPt(view, e.to, r ?? undefined), to: this.playerPt(view, e.from, r ?? undefined), face: { kind: 'res', resource: r! } as FlightFace }));
        sound.play('trade-done', { gain: e.from === me || e.to === me ? 1 : 0.3 });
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
        sound.play('award', { gain: e.player === me || prev?.id === me ? 1 : 0.5 });
        this.banner(`${name(e.player)} ${e.player === me ? 'take' : 'takes'} the ${kind === 'road' ? ROAD_LABEL : ARMY_LABEL}`, e.player === me ? 'me' : 'info', undefined, 1700);
        return;
      }
      case 'turnStarted': {
        if (view.settings.mode !== 'classic') return;
        if (e.player === me) {
          this.banner('Your turn', 'me', undefined, 1300);
          sound.play('your-turn');
        }
        return;
      }
      case 'specialBuildStarted': {
        this.banner(e.player === me ? 'Your build break' : `Build break: ${name(e.player)}`, e.player === me ? 'me' : 'info', 'Build or buy, then finish', 1600);
        if (e.player === me) sound.play('your-turn');
        return;
      }
      case 'robberTurn': {
        if (e.player === me) this.banner('Move the bandit', 'me', e.reason === 'knight' ? DEV_LABEL.knight : 'A seven was rolled', 1500);
        // in Rush the bandit can come to you out of nowhere
        if (e.player === me && view.settings.mode === 'rush') sound.play('your-turn', { gain: 0.8 });
        return;
      }
      case 'built':
      case 'tradeOffered':
      case 'gameOver':
      case 'gameStarted':
        this.sfx(e, view);
        return;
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
