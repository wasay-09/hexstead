import { seedFrom, type Rng } from '../src/rng';
// Randomised full games with invariant checks after every action.
// Default run is small; set FUZZ_GAMES=2000 for the full run.
import { afterAll, describe, expect, it } from 'vitest';
import {
  applyAction,
  applySystem,
  autoAction,
  legalActions,
  pendingActors,
  playerView,
  victoryPoints,
  legalSettlementVertices,
  COSTS,
  RESOURCES,
  type ResourceCounts,
  type Action,
  type GameSettings,
  type GameState,
  type ActionResult,
  type SystemAction,
  type GameEvent,
} from '../src/index';
import { checkInvariants, newGame } from './helpers';
import { nextRandom, randInt } from '../src/rng';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const GAMES = Number(env.FUZZ_GAMES ?? 25);
const CLASSIC_TURN_CAP = 600;
const RUSH_ROLL_CAP = 1000;

const WEIGHTS: Record<Action['type'], number> = {
  placeCity: 40,
  placeSettlement: 30,
  placeRoad: 4,
  buyDevCard: 10,
  playKnight: 6,
  playRoadBuilding: 6,
  playYearOfPlenty: 0.4,
  playMonopoly: 0.8,
  bankTrade: 0.6,
  offerTrade: 0.08,
  respondTrade: 2,
  confirmTrade: 6,
  cancelTrade: 0.5,
  endTurn: 3,
  rollDice: 1,
  discard: 1,
  moveRobber: 1,
  steal: 1,
  requestSpecialBuild: 0.4,
  voteRoll: 0.2,
};

/** Goal-directed weights so games finish in a sane number of turns, but every action type stays reachable. */
function weightFor(s: GameState, pid: string, a: Action, goal: ResourceCounts | null): number {
  const p = s.players.find((x) => x.id === pid)!;
  let w = WEIGHTS[a.type];
  if (a.type === 'bankTrade' && goal) {
    const getR = RESOURCES.find((r) => a.get[r] > 0)!;
    const giveR = RESOURCES.find((r) => a.give[r] > 0)!;
    const needGet = p.resources[getR] < goal[getR];
    const spareGive = p.resources[giveR] - a.give[giveR] >= goal[giveR];
    if (needGet && spareGive) w = 30;
  }
  if (a.type === 'placeRoad' && s.phase !== 'setup' && s.phase !== 'roadBuilding' && legalSettlementVertices(s, pid).length === 0) w = 20;
  return w;
}

function goalFor(s: GameState, pid: string): ResourceCounts | null {
  if (s.phase !== 'main' && s.phase !== 'rush') return null;
  const p = s.players.find((x) => x.id === pid)!;
  const hasSettlement = Object.values(s.buildings).some((b) => b.owner === pid && b.kind === 'settlement');
  if (p.citiesLeft > 0 && hasSettlement) return COSTS.city;
  const spots = p.settlementsLeft > 0 && legalSettlementVertices({ ...s, phase: s.phase }, pid).length > 0;
  if (spots) return COSTS.settlement;
  if (p.roadsLeft > 0) return COSTS.road;
  return COSTS.devCard;
}

/** Setup settlement heuristic: pips + resource diversity, random among the top 5. */
function setupPick(rng: Rng, s: GameState, acts: Action[]): Action {
  const score = (a: Action) => {
    if (a.type !== 'placeSettlement') return 0;
    const kinds = new Set<string>();
    let pips = 0;
    for (const t of s.board.vertices[a.vertex].tiles) {
      const tile = s.board.tiles[t];
      if (tile.number === null) continue;
      pips += 6 - Math.abs(7 - tile.number);
      kinds.add(tile.kind);
    }
    return pips + 2 * kinds.size;
  };
  const top = [...acts].sort((x, y) => score(y) - score(x)).slice(0, 5);
  return top[randInt(rng, top.length)];
}

function choose(rng: Rng, s: GameState, pid: string, acts: Action[]): Action {
  if (s.phase === 'setup' && acts[0]?.type === 'placeSettlement') return setupPick(rng, s, acts);
  const goal = goalFor(s, pid);
  const ws = acts.map((a) => weightFor(s, pid, a, goal));
  const total = ws.reduce((a, b) => a + b, 0);
  let r = nextRandom(rng) * total;
  for (let i = 0; i < acts.length; i++) {
    r -= ws[i];
    if (r <= 0) return acts[i];
  }
  return acts[acts.length - 1];
}

const HIDDEN_KEYS = ['"rng"', '"devDeck"', '"diceState"', '"deck"', '"sevens"'];

function sometimesDeepChecks(rng: Rng, s: GameState) {
  if (nextRandom(rng) < 0.01) {
    for (const p of s.players) {
      const v = playerView(s, p.id);
      const json = JSON.stringify(v);
      for (const k of HIDDEN_KEYS) expect(json.includes(k)).toBe(false);
      for (const o of v.players) expect((o as unknown as Record<string, unknown>).resources).toBeUndefined();
    }
  }
}

/** Dev cards / knights played per state (tracked from events so invariants stay O(board)). */
const playedOf = new WeakMap<GameState, { dev: number; knights: number }>();

const seenActions = new Set<string>();
const seenEvents = new Set<string>();

function track(prev: GameState, r: ActionResult): GameState {
  for (const e of r.events) seenEvents.add(e.type);
  const pc = { ...(playedOf.get(prev) ?? { dev: 0, knights: 0 }) };
  for (const e of r.events) {
    if (e.type === 'devCardPlayed') {
      pc.dev++;
      if (e.card === 'knight') pc.knights++;
    }
    // Every event is logged, in order.
  }
  const tail = r.state.log.slice(r.state.log.length - r.events.length).map((l) => l.event);
  expect(tail).toEqual(r.events);
  playedOf.set(r.state, pc);
  checkInvariants(r.state, pc);
  return r.state;
}

function step(s: GameState, pid: string, a: Action): GameState {
  const before = Math.random() < 0.005 ? JSON.stringify(s) : null;
  const r = applyAction(s, pid, a);
  if (!r.ok) throw new Error(`legal action rejected: ${pid} ${JSON.stringify(a)} -> ${r.error} (phase ${s.phase})`);
  if (before !== null) expect(JSON.stringify(s)).toBe(before); // purity
  seenActions.add(a.type);
  return track(s, r);
}

function system(s: GameState, a: SystemAction): GameState {
  const r = applySystem(s, a);
  if (!r.ok) throw new Error(`system action rejected: ${JSON.stringify(a)} -> ${r.error}`);
  return track(s, r);
}

interface Result {
  finished: boolean;
  turns: number;
  actions: number;
}

function playClassic(seed: number, n: number, extra: Partial<GameSettings>): Result {
  const rng = { rng: seedFrom(seed * 7919 + 13) };
  let s = newGame(n, extra, seed);
  let actions = 0;
  while (s.phase !== 'gameOver' && s.turn < CLASSIC_TURN_CAP) {
    const pending = pendingActors(s);
    expect(pending.length).toBeGreaterThan(0);
    // Timer path: autoAction must always be legal for pending actors.
    if (nextRandom(rng) < 0.05) {
      const pid = pending[randInt(rng, pending.length)];
      const a = autoAction(s, pid);
      expect(a).not.toBeNull();
      s = step(s, pid, a!);
      actions++;
      continue;
    }
    let pid = pending[randInt(rng, pending.length)];
    if (nextRandom(rng) < 0.2) {
      const others = s.players.map((p) => p.id).filter((id) => legalActions(s, id).length > 0);
      if (others.length) pid = others[randInt(rng, others.length)];
    }
    const acts = legalActions(s, pid);
    if (acts.length === 0) throw new Error(`no legal actions for pending ${pid} in ${s.phase}`);
    s = step(s, pid, choose(rng, s, pid, acts));
    sometimesDeepChecks(rng, s);
    actions++;
  }
  if (s.phase === 'gameOver') {
    expect(victoryPoints(s, s.winner!)).toBeGreaterThanOrEqual(s.settings.victoryPoints);
  } else if (env.FUZZ_DIAG) {
    console.log(
      `[cap] seed ${seed} target ${s.settings.victoryPoints} deck ${s.devDeck.length} bank ${JSON.stringify(s.bank)}`,
      s.players.map((p) => ({
        vp: victoryPoints(s, p.id),
        S: p.settlementsLeft,
        C: p.citiesLeft,
        R: p.roadsLeft,
        lr: p.longestRoadLength,
        LR: p.hasLongestRoad,
        LA: p.hasLargestArmy,
        k: p.playedKnights,
        dev: p.devCards.join(','),
        hand: JSON.stringify(p.resources),
        stats: JSON.stringify(p.stats),
        evts: Object.entries(s.log.reduce((m, l) => ((m[l.event.type] = (m[l.event.type] ?? 0) + 1), m), {} as Record<string, number>)).join(' '),
        spots: legalSettlementVertices({ ...s, phase: 'main', currentPlayer: p.seat }, p.id).length,
      })),
    );
  }
  return { finished: s.phase === 'gameOver', turns: s.turn, actions };
}

function playRush(seed: number, n: number, extra: Partial<GameSettings>): Result {
  const rng = { rng: seedFrom(seed * 104729 + 7) };
  let s = newGame(n, { mode: 'rush', ...extra }, seed);
  let actions = 0;
  // Setup is turn-based.
  while (s.phase === 'setup') {
    const pid = pendingActors(s)[0];
    s = step(s, pid, choose(rng, s, pid, legalActions(s, pid)));
  }
  expect(s.phase).toBe('rush');
  let guard = 0;
  while (s.phase !== 'gameOver' && s.rush!.rolls < RUSH_ROLL_CAP) {
    if (++guard > 200_000) throw new Error('rush stuck');
    const pending = pendingActors(s);
    const x = nextRandom(rng);
    if (pending.length === 0 && x < 0.15) {
      s = system(s, { type: 'rushRoll' });
      continue;
    }
    if (pending.length > 0 && x < 0.1) {
      // rushRoll must be refused while a discard/robber is pending.
      expect(applySystem(s, { type: 'rushRoll' }).ok).toBe(false);
      const pid = pending[randInt(rng, pending.length)];
      s = step(s, pid, autoAction(s, pid)!);
      actions++;
      continue;
    }
    if (s.trades.length && x > 0.97) {
      s = system(s, { type: 'expireTrade', offerId: s.trades[0].id });
      continue;
    }
    const pid = s.players[randInt(rng, s.players.length)].id;
    const acts = legalActions(s, pid);
    if (acts.length === 0) {
      // Locked players (discard lock) have nothing; pending actors always do.
      if (pending.includes(pid)) throw new Error(`pending ${pid} has no legal actions`);
      continue;
    }
    s = step(s, pid, choose(rng, s, pid, acts));
    sometimesDeepChecks(rng, s);
    actions++;
  }
  return { finished: s.phase === 'gameOver', turns: s.rush!.rolls, actions };
}

const CONFIGS: { name: string; n: number; rush?: boolean; extra?: Partial<GameSettings> }[] = [
  { name: 'classic base 2p', n: 2 },
  { name: 'classic base 3p', n: 3 },
  { name: 'classic base 4p', n: 4 },
  { name: 'classic extended 5p', n: 5, extra: { map: 'extended' } },
  { name: 'classic extended 6p', n: 6, extra: { map: 'extended' } },
  { name: 'rush 4p', n: 4, rush: true },
  { name: 'rush 2p', n: 2, rush: true },
];

describe('fuzz: complete games with invariants', () => {
  afterAll(() => {
    const allActions: Action['type'][] = Object.keys(WEIGHTS) as Action['type'][];
    const missingActions = allActions.filter((t) => !seenActions.has(t));
    const allEvents: GameEvent['type'][] = [
      'gameStarted', 'turnStarted', 'diceRolled', 'resourcesProduced', 'setupResources', 'built', 'discardRequired',
      'discarded', 'robberMoved', 'stolen', 'nothingToSteal', 'devCardBought', 'devCardPlayed', 'yearOfPlenty',
      'monopoly', 'bankTraded', 'tradeOffered', 'tradeResponded', 'tradeCompleted', 'tradeCancelled', 'longestRoad',
      'largestArmy', 'turnEnded', 'specialBuildRequested', 'specialBuildStarted', 'rollVoted', 'robberTurn',
      'friendlyRobberNoTiles', 'bankShortage', 'gameOver',
    ];
    const missingEvents = allEvents.filter((t) => !seenEvents.has(t) && t !== 'gameStarted');
    console.log(`[fuzz] action types never applied: ${missingActions.join(', ') || 'none'}; events never emitted: ${missingEvents.join(', ') || 'none'}`);
    if (GAMES >= 25) {
      expect(missingActions).toEqual([]);
      // These two need rare board situations; every other event must occur.
      expect(missingEvents.filter((e) => e !== 'friendlyRobberNoTiles' && e !== 'bankShortage')).toEqual([]);
    }
  });

  for (const cfg of CONFIGS) {
    it(`${cfg.name} × ${GAMES}`, () => {
      let finished = 0;
      let totalTurns = 0;
      let totalActions = 0;
      for (let g = 0; g < GAMES; g++) {
        const seed = 1000 * (cfg.n + (cfg.rush ? 10 : 0)) + g;
        const extra: Partial<GameSettings> = {
          ...cfg.extra,
          dice: g % 2 === 0 ? 'balanced' : 'random',
          friendlyRobber: g % 3 !== 0,
          discardLimit: [7, 5, 9][g % 3],
          victoryPoints: g % 5 === 4 ? 5 : 10,
        };
        const r = cfg.rush ? playRush(seed, cfg.n, extra) : playClassic(seed, cfg.n, extra);
        if (r.finished) finished++;
        totalTurns += r.turns;
        totalActions += r.actions;
      }
      const capRate = (GAMES - finished) / GAMES;
      console.log(
        `[fuzz] ${cfg.name}: ${GAMES} games, ${finished} finished, cap rate ${(capRate * 100).toFixed(2)}%, avg ${
          cfg.rush ? 'rolls' : 'turns'
        } ${(totalTurns / GAMES).toFixed(1)}, avg actions ${(totalActions / GAMES).toFixed(0)}`,
      );
      expect(capRate).toBeLessThanOrEqual(0.02);
    }, 600_000);
  }
});
