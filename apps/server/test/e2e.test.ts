// Integration tests against the REAL engine over real WebSockets.
// Skipped automatically while packages/engine/src/index.ts does not exist.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { adaptEngine, type Engine } from '../src/engine';
import { createServer, type RunningServer } from '../src/server';
import type { Timing } from '../src/timing';
import type { Action, GameEvent, GameState, GameView, PlayerId, ServerMsg } from '../src/types';
import { WsClient } from './wsClient';

process.env.HEXSTEAD_QUIET = '1';

const ENGINE_INDEX = fileURLToPath(new URL('../../../packages/engine/src/index.ts', import.meta.url));
const engineAvailable = existsSync(ENGINE_INDEX);

type EngineMod = Record<string, any>;

async function loadMod(): Promise<EngineMod> {
  return (await import('@hexstead/engine')) as EngineMod;
}

function rng(seed: number) {
  return () => {
    let t = (seed = (seed + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Table {
  server: RunningServer;
  engine: Engine;
  mod: EngineMod;
  clients: WsClient[];
  /** seat id → client */
  bySeat: Map<PlayerId, WsClient>;
  code: string;
  state(): GameState;
}

let open: RunningServer[] = [];
afterEach(async () => {
  WsClient.disposeAll();
  for (const s of open) await s.close();
  open = [];
});

async function table(n: number, settings: Record<string, unknown>, timing?: Partial<Timing>): Promise<Table> {
  const mod = await loadMod();
  const engine = adaptEngine(mod);
  const server = createServer({ engine, staticDir: null, timing, actionRate: { burst: 1e6, perSecond: 1e6 }, messageRate: { burst: 1e6, perSecond: 1e6 } });
  open.push(server);
  const port = await server.listen(0, '127.0.0.1');
  const url = `ws://127.0.0.1:${port}/ws`;
  const clients: WsClient[] = [];
  for (let i = 0; i < n; i++) {
    const c = new WsClient(url);
    await c.open();
    await c.hello(null, `Bot${i}`);
    clients.push(c);
  }
  const roomP = clients[0].next('room');
  clients[0].send({ t: 'createRoom', name: 'Bot0', settings });
  const code = (await roomP).room.code;
  for (let i = 1; i < n; i++) {
    const p = clients[i].next('room', (m) => m.you !== null);
    clients[i].send({ t: 'joinRoom', code, name: `Bot${i}` });
    await p;
    const r = clients[i].next('room', (m) => m.room.players.find((pl) => pl.id === m.you)?.ready === true);
    clients[i].send({ t: 'setReady', ready: true });
    await r;
  }
  const games = clients.map((c) => c.next('game'));
  clients[0].send({ t: 'startGame' });
  await Promise.all(games);
  const bySeat = new Map<PlayerId, WsClient>();
  for (const c of clients) bySeat.set(c.last('room')!.you!, c);
  return { server, engine, mod, clients, bySeat, code, state: () => server.hub.rooms.get(code)!.game! };
}

/** Assert a `game` view sent to `viewer` leaks nothing about other hands. */
function assertNoLeak(view: GameView, viewer: PlayerId | null, raw: string) {
  expect(raw).not.toMatch(/"devDeck"\s*:/);
  expect(raw).not.toMatch(/"rng"\s*:/);
  expect(raw).not.toMatch(/"diceState"\s*:/);
  expect(raw).not.toMatch(/"balanced"\s*:/);
  expect(view.me).toBe(viewer);
  if (viewer === null) expect(view.hand).toBeNull();
  if (view.phase !== 'gameOver') {
    assertEventsRedacted((view.log ?? []).map((l) => l.event), viewer);
    for (const p of view.players) {
      const keys = Object.keys(p);
      expect(keys).not.toContain('resources');
      expect(keys).not.toContain('devCards');
      expect(keys).not.toContain('devCardsBoughtThisTurn');
      expect(p.revealedDevCards).toBeUndefined();
    }
  }
}

function assertEventsRedacted(events: GameEvent[], viewer: PlayerId | null) {
  for (const e of events) {
    if (e.type === 'stolen' && viewer !== e.thief && viewer !== e.victim) expect(e.resource).toBeNull();
    if (e.type === 'devCardBought' && viewer !== e.player) expect(e.card).toBeNull();
    // discards are public since the engine change (rules §8 clarification): `discarded.resources` is visible to all
  }
}

/** Pick a random legal move, biased towards building so games actually end. */
function choose(mod: EngineMod, engine: Engine, s: GameState, p: PlayerId, rand: () => number): Action | null {
  const legal: Action[] = typeof mod.legalActions === 'function' ? mod.legalActions(s, p) : [];
  const auto = () => engine.autoAction(s, p);
  if (['setup', 'discard', 'moveRobber', 'steal'].includes(s.phase) || !legal.length) return auto();
  const of = (...types: Action['type'][]) => legal.filter((a) => types.includes(a.type));
  const pick = (as: Action[]) => as[Math.floor(rand() * as.length)];
  const builds = of('placeCity', 'placeSettlement');
  if (builds.length) return pick(builds);
  const roll = of('rollDice');
  if (roll.length && rand() < 0.8) return roll[0];
  const dev = of('buyDevCard');
  if (dev.length && rand() < 0.6) return dev[0];
  const play = of('playKnight', 'playRoadBuilding', 'playYearOfPlenty', 'playMonopoly');
  if (play.length && rand() < 0.4) return pick(play);
  const roads = of('placeRoad');
  if (roads.length && rand() < 0.5) return pick(roads);
  const bank = of('bankTrade');
  if (bank.length && rand() < 0.5) return pick(bank);
  if (roll.length) return roll[0];
  const end = of('endTurn');
  if (end.length) return end[0];
  const other = legal.filter((a) => !['offerTrade', 'respondTrade', 'confirmTrade', 'cancelTrade', 'requestSpecialBuild'].includes(a.type));
  return other.length ? pick(other) : auto();
}

describe.skipIf(!engineAvailable)('real engine', () => {
  it(
    'full scripted 3-player classic game over WebSockets until gameOver, with no hidden-info leaks',
    async () => {
      const t = await table(3, { turnTimer: 0, victoryPoints: 6 });
      const rand = rng(42);
      const seqs = new Map<WsClient, number>();
      let steps = 0;
      while (t.state().phase !== 'gameOver' && steps < 6000) {
        const s = t.state();
        const actors = t.engine.pendingActors(s);
        expect(actors.length).toBeGreaterThan(0);
        const p = actors[0];
        const a = choose(t.mod, t.engine, s, p, rand);
        expect(a, `no action for ${p} in ${s.phase}`).not.toBeNull();
        const c = t.bySeat.get(p)!;
        const seq = (seqs.get(c) ?? 0) + 1;
        seqs.set(c, seq);
        const ack = c.next('actionAck', (m) => m.seq === seq);
        // Everyone receives the resulting snapshot.
        const views = t.clients.map((cl) => cl.next('game'));
        c.send({ t: 'action', seq, action: a! });
        const r = await ack;
        expect(r.ok, `${a!.type} rejected: ${r.error}`).toBe(true);
        await Promise.all(views);
        steps++;
      }
      expect(t.state().phase).toBe('gameOver');
      expect(t.state().winner).toBeTruthy();
      expect(t.server.hub.rooms.get(t.code)!.status).toBe('finished');

      // The room broadcast follows the final game snapshot; let it arrive.
      const until = Date.now() + 2000;
      while (Date.now() < until && !t.clients.every((c) => c.last('room')?.room.status === 'finished')) {
        await new Promise((r) => setTimeout(r, 5));
      }
      // Inspect every message each client received.
      for (const c of t.clients) {
        const me = c.last('room')!.you;
        for (let i = 0; i < c.msgs.length; i++) {
          const m = c.msgs[i] as ServerMsg;
          if (m.t === 'game') assertNoLeak(m.view, me, c.raw[i]);
          if (m.t === 'events') assertEventsRedacted(m.events, me);
        }
        const final = c.last('game')!.view;
        expect(final.phase).toBe('gameOver');
        expect(final.deadline).toBeNull();
        expect(c.last('room')!.room.status).toBe('finished');
      }

      // Rematch returns everyone to the lobby.
      const back = t.clients[1].next('room', (m) => m.room.status === 'lobby');
      const hostClient = t.clients[0];
      hostClient.send({ t: 'rematch' });
      expect((await back).room.players.every((p) => !p.ready)).toBe(true);
    },
    60_000,
  );

  it('an opponent never receives another player\'s resource breakdown or dev cards', async () => {
    const t = await table(3, { turnTimer: 0 });
    const rand = rng(7);
    // Play through setup and a few turns.
    let seq = 0;
    while (t.state().turn < 6 && t.state().phase !== 'gameOver') {
      const s = t.state();
      const p = t.engine.pendingActors(s)[0];
      const a = choose(t.mod, t.engine, s, p, rand)!;
      const c = t.bySeat.get(p)!;
      const n = ++seq;
      const ack = c.next('actionAck', (m) => m.seq === n);
      c.send({ t: 'action', seq: n, action: a });
      expect((await ack).ok).toBe(true);
    }
    const s = t.state();
    for (const [seat, c] of t.bySeat) {
      const g = c.last('game')!;
      const raw = c.raw[c.msgs.lastIndexOf(g)];
      assertNoLeak(g.view, seat, raw);
      const mine = s.players.find((p) => p.id === seat)!;
      expect(g.view.hand!.resources).toEqual(mine.resources);
      // The JSON never mentions an opponent's exact hand object alongside their id.
      const parsed = JSON.parse(raw);
      for (const p of parsed.view.players) expect(p).not.toHaveProperty('resources');
    }
    // A spectator sees no hand at all.
    const spec = new WsClient(`ws://127.0.0.1:${(t.server.http.address() as any).port}/ws`);
    await spec.open();
    await spec.hello();
    const gp = spec.next('game');
    spec.send({ t: 'spectate', code: t.code });
    const g = await gp;
    assertNoLeak(g.view, null, spec.raw[spec.msgs.lastIndexOf(g)]);
    spec.close();
  }, 30_000);

  it('reconnect with token restores seat and sends a game snapshot', async () => {
    const t = await table(2, { turnTimer: 0 });
    const c = t.bySeat.get('p1')!;
    const token = c.msgs.find((m) => m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }>;
    const other = t.bySeat.get('p0')!;
    const disc = other.next('game', (m) => m.view.players.find((p) => p.id === 'p1')!.connected === false);
    c.ws.terminate();
    await disc;
    const url = `ws://127.0.0.1:${(t.server.http.address() as any).port}/ws`;
    const c2 = new WsClient(url);
    await c2.open();
    const g = c2.next('game');
    const r = c2.next('room');
    const h = c2.next('chatHistory');
    await c2.hello(token.token);
    expect((await r).you).toBe('p1');
    expect((await g).view.me).toBe('p1');
    await h;
    expect(t.state().players.find((p) => p.id === 'p1')!.connected).toBe(true);
  });

  it('classic timers auto-play setup placements and turns (shrunk durations)', async () => {
    const t = await table(3, { turnTimer: 15 }, { secondMs: 2, minSubMs: 10 });
    // 15 "s" = 30 ms per placement/turn. Setup = 6 placements, then turns.
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && t.state().turn < 4) await new Promise((r) => setTimeout(r, 20));
    expect(t.state().turn).toBeGreaterThanOrEqual(4);
    const evs = t.clients[0].msgs.flatMap((m) => (m.t === 'events' ? m.events : []));
    const autos = evs.filter((e) => e.type === 'autoAction') as Extract<GameEvent, { type: 'autoAction' }>[];
    expect(autos.some((e) => e.action === 'placeSettlement')).toBe(true);
    expect(autos.some((e) => e.action === 'placeRoad')).toBe(true);
    expect(autos.some((e) => e.action === 'rollDice')).toBe(true);
    expect(autos.some((e) => e.action === 'endTurn')).toBe(true);
    // Every game view during the timed game carried a deadline.
    const views = t.clients[1].msgs.filter((m) => m.t === 'game') as Extract<ServerMsg, { t: 'game' }>[];
    expect(views.filter((v) => v.view.phase !== 'gameOver').every((v) => typeof v.view.deadline === 'number')).toBe(true);
  });

  it('rush: setup on timers, dice timer rolls, voteRoll rolls immediately', async () => {
    const t = await table(2, { mode: 'rush', rushDiceInterval: 20 }, { secondMs: 1000, rushSetupMs: 5 });
    const inRush = t.clients[0].next('game', (m) => m.view.phase === 'rush');
    const { view } = await inRush;
    expect(t.state().phase).toBe('rush');
    const rolls0 = t.state().rush!.rolls;
    // Interval is 20 s: nothing rolls on its own during this test unless votes complete.
    expect(view.deadline).toBeGreaterThan(Date.now() + 10_000);
    const a = t.bySeat.get('p0')!;
    const b = t.bySeat.get('p1')!;
    const ack1 = a.next('actionAck');
    a.send({ t: 'action', seq: 1, action: { type: 'voteRoll' } });
    expect((await ack1).ok).toBe(true);
    expect(t.state().rush!.rolls).toBe(rolls0);
    const rolled = a.next('events', (m) => m.events.some((e) => e.type === 'diceRolled'));
    const ack2 = b.next('actionAck');
    b.send({ t: 'action', seq: 1, action: { type: 'voteRoll' } });
    expect((await ack2).ok).toBe(true);
    await rolled;
    expect(t.state().rush!.rolls).toBe(rolls0 + 1);
  });

  it('rush: dice timer fires on its own', async () => {
    // 7s pause the dice for discards/robber moves: shrink those timers too.
    const t = await table(2, { mode: 'rush', rushDiceInterval: 5 }, { secondMs: 10, rushSetupMs: 5, rushDiscardMs: 5, rushRobberMs: 5 });
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && (t.state().rush?.rolls ?? 0) < 3) await new Promise((r) => setTimeout(r, 10));
    expect(t.state().rush!.rolls).toBeGreaterThanOrEqual(3);
  });
});

describe.runIf(!engineAvailable)('real engine (pending)', () => {
  it.skip('packages/engine/src/index.ts not found — integration tests skipped', () => {});
});
