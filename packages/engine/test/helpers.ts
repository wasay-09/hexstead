import { expect } from 'vitest';
import {
  RESOURCES,
  applyAction,
  autoAction,
  createGame,
  defaultSettings,
  emptyCounts,
  victoryPoints,
  type Action,
  type ActionResult,
  type GameEvent,
  type GameSettings,
  type GameState,
  type PlayerColor,
  type PlayerId,
  type ResourceCounts,
  PLAYER_COLORS,
  BANK_SIZE,
  DEV_DECK_COUNTS,
  DEV_CARDS,
} from '../src/index';

export function players(n: number): { id: PlayerId; name: string; color: PlayerColor }[] {
  return Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: PLAYER_COLORS[i] }));
}

export function newGame(n = 4, overrides: Partial<GameSettings> = {}, seed: number | string = 1): GameState {
  const mode = overrides.mode ?? 'classic';
  const map = overrides.map ?? (n > 4 ? 'extended' : 'base');
  const settings: GameSettings = { ...defaultSettings(mode), map, maxPlayers: n, ...overrides };
  return createGame({ id: 'g', seed, settings, players: players(n) });
}

/** Apply and expect success. */
export function act(s: GameState, pid: PlayerId, a: Action): ActionResult {
  const r = applyAction(s, pid, a);
  if (!r.ok) throw new Error(`Expected ${a.type} by ${pid} to succeed: ${r.error}`);
  return r;
}

/** Apply and expect failure; returns the error. */
export function rejects(s: GameState, pid: PlayerId, a: Action): string {
  const r = applyAction(s, pid, a);
  expect(r.ok, `expected ${a?.type} by ${pid} to fail`).toBe(false);
  expect(r.state).toBe(s);
  return r.error!;
}

export function cur(s: GameState): PlayerId {
  return s.players[s.currentPlayer].id;
}

export function P(s: GameState, id: PlayerId) {
  return s.players.find((p) => p.id === id)!;
}

/** Run setup with autoAction until it is over. */
export function autoSetup(s: GameState): GameState {
  while (s.phase === 'setup') s = act(s, cur(s), autoAction(s, cur(s))!).state;
  return s;
}

/**
 * A game right after setup with an EMPTY board: no buildings/roads, empty hands,
 * full bank, phase preRoll (classic) or rush, seat 0 to move. Tests then place
 * pieces directly with put*().
 */
export function blankGame(n = 4, overrides: Partial<GameSettings> = {}, seed: number | string = 1): GameState {
  let s = autoSetup(newGame(n, overrides, seed));
  s = structuredClone(s);
  s.buildings = {};
  s.roads = {};
  const bank = BANK_SIZE[s.settings.map];
  for (const r of RESOURCES) s.bank[r] = bank;
  for (const p of s.players) {
    p.resources = emptyCounts();
    p.settlementsLeft = 5;
    p.citiesLeft = 4;
    p.roadsLeft = 15;
    p.longestRoadLength = 0;
    p.hasLongestRoad = false;
    p.stats.resourcesGained = emptyCounts();
  }
  s.log = [];
  s.diceHistory = [];
  return s;
}

/** Give a player cards from the bank (keeps conservation). */
export function give(s: GameState, pid: PlayerId, c: Partial<ResourceCounts>): void {
  const p = P(s, pid);
  for (const r of RESOURCES) {
    const n = c[r] ?? 0;
    s.bank[r] -= n;
    p.resources[r] += n;
  }
}

/** Set a player's hand exactly (from/to the bank). */
export function setHand(s: GameState, pid: PlayerId, c: Partial<ResourceCounts>): void {
  const p = P(s, pid);
  for (const r of RESOURCES) {
    s.bank[r] += p.resources[r];
    p.resources[r] = 0;
  }
  give(s, pid, c);
}

export function putSettlement(s: GameState, pid: PlayerId, v: number, kind: 'settlement' | 'city' = 'settlement'): void {
  s.buildings[v] = { owner: pid, kind };
  if (kind === 'settlement') P(s, pid).settlementsLeft--;
  else P(s, pid).citiesLeft--;
}

export function putRoad(s: GameState, pid: PlayerId, e: number): void {
  s.roads[e] = pid;
  P(s, pid).roadsLeft--;
}

/** Give a dev card directly into a player's playable hand (taken from the deck). */
export function giveDev(s: GameState, pid: PlayerId, card: GameState['devDeck'][number], bought = false): void {
  const i = s.devDeck.indexOf(card);
  if (i < 0) throw new Error('card not in deck');
  s.devDeck.splice(i, 1);
  (bought ? P(s, pid).devCardsBoughtThisTurn : P(s, pid).devCards).push(card);
}

export function eventsOf<T extends GameEvent['type']>(events: GameEvent[], type: T): Extract<GameEvent, { type: T }>[] {
  return events.filter((e) => e.type === type) as Extract<GameEvent, { type: T }>[];
}

/** Edge id between two vertices. */
export function edgeBetween(s: GameState, a: number, b: number): number {
  const e = s.board.edges.find((x) => x.vertices.includes(a) && x.vertices.includes(b));
  if (!e) throw new Error(`no edge ${a}-${b}`);
  return e.id;
}

/** A simple path of `len` edges starting at vertex `start` (deterministic DFS). Returns vertices (len+1). */
export function simplePath(s: GameState, start: number, len: number, avoid: Set<number> = new Set()): number[] {
  const path = [start];
  const seen = new Set([start, ...avoid]);
  const go = (): boolean => {
    if (path.length === len + 1) return true;
    const v = path[path.length - 1];
    for (const n of s.board.vertices[v].neighbors) {
      if (seen.has(n)) continue;
      seen.add(n);
      path.push(n);
      if (go()) return true;
      path.pop();
      seen.delete(n);
    }
    return false;
  };
  if (!go()) throw new Error('no path');
  return path;
}

export function pathEdges(s: GameState, verts: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < verts.length; i++) out.push(edgeBetween(s, verts[i], verts[i + 1]));
  return out;
}

// ── Invariants (used by fuzz + unit tests) ───────────────────────────────────

/** `played` (optional, for speed): dev cards / knights played so far, tracked by the caller from events. */
export function checkInvariants(s: GameState, played?: { dev: number; knights: number }): void {
  checkConservation(s, played, true);
}

/** Resource/piece/dev-card conservation and VP consistency; `placements` adds board legality checks. */
export function checkConservation(s: GameState, played?: { dev: number; knights: number }, placements = false): void {
  const bankSize = BANK_SIZE[s.settings.map];
  // Resource conservation.
  for (const r of RESOURCES) {
    let total = s.bank[r];
    for (const p of s.players) {
      if (p.resources[r] < 0) throw new Error(`negative ${r} for ${p.id}`);
      total += p.resources[r];
    }
    if (s.bank[r] < 0) throw new Error(`negative bank ${r}`);
    if (total !== bankSize) throw new Error(`${r} not conserved: ${total} != ${bankSize}`);
  }
  // Pieces.
  for (const p of s.players) {
    const mine = Object.values(s.buildings).filter((b) => b.owner === p.id);
    const nS = mine.filter((b) => b.kind === 'settlement').length;
    const nC = mine.filter((b) => b.kind === 'city').length;
    const nR = Object.values(s.roads).filter((o) => o === p.id).length;
    if (nS + p.settlementsLeft !== 5) throw new Error(`settlement pieces ${p.id}: ${nS}+${p.settlementsLeft}`);
    if (nC + p.citiesLeft !== 4) throw new Error(`city pieces ${p.id}`);
    if (nR + p.roadsLeft !== 15) throw new Error(`road pieces ${p.id}`);
    if (p.settlementsLeft < 0 || p.citiesLeft < 0 || p.roadsLeft < 0) throw new Error('negative pieces');
  }
  // Dev cards: deck + hands + played = total.
  const totalDev = DEV_CARDS.reduce((a, c) => a + DEV_DECK_COUNTS[s.settings.map][c], 0);
  const devPlayed = played?.dev ?? s.log.filter((e) => e.event.type === 'devCardPlayed').length;
  const inHands = s.players.reduce((a, p) => a + p.devCards.length + p.devCardsBoughtThisTurn.length, 0);
  if (s.devDeck.length + inHands + devPlayed !== totalDev) throw new Error(`dev cards not conserved`);
  const knights = played?.knights ?? s.log.filter((e) => e.event.type === 'devCardPlayed' && e.event.card === 'knight').length;
  if (knights !== s.players.reduce((a, p) => a + p.playedKnights, 0)) throw new Error('knight count mismatch');
  // Placement legality: distance rule; roads connected; settlements (post-setup) touch own road.
  if (placements) checkPlacements(s);
  checkVp(s);
}

function checkPlacements(s: GameState): void {
  for (const k of Object.keys(s.buildings)) {
    const v = Number(k);
    for (const n of s.board.vertices[v].neighbors) if (s.buildings[n]) throw new Error(`distance rule broken at ${v}`);
    const owner = s.buildings[v].owner;
    if (s.phase !== 'setup' && !s.board.vertices[v].edges.some((e) => s.roads[e] === owner)) {
      throw new Error(`building ${v} not touching own road`);
    }
  }
  // Every road component of a player contains one of their buildings. (Flood fill may pass opponent
  // buildings: a road built before an opponent settled in the middle stays legal.)
  for (const p of s.players) {
    const own = Object.keys(s.roads).map(Number).filter((e) => s.roads[e] === p.id);
    const reached = new Set<number>();
    const stack: number[] = Object.keys(s.buildings).map(Number).filter((v) => s.buildings[v].owner === p.id);
    const seenV = new Set(stack);
    while (stack.length) {
      const v = stack.pop()!;
      for (const e of s.board.vertices[v].edges) {
        if (s.roads[e] !== p.id || reached.has(e)) continue;
        reached.add(e);
        const [a, b] = s.board.edges[e].vertices;
        const w = a === v ? b : a;
        if (!seenV.has(w)) {
          seenV.add(w);
          stack.push(w);
        }
      }
    }
    if (reached.size !== own.length) throw new Error(`disconnected road for ${p.id}`);
  }
}

function checkVp(s: GameState): void {
  // VP consistency.
  for (const p of s.players) {
    let vp = 0;
    for (const b of Object.values(s.buildings)) if (b.owner === p.id) vp += b.kind === 'city' ? 2 : 1;
    if (p.hasLongestRoad) vp += 2;
    if (p.hasLargestArmy) vp += 2;
    vp += [...p.devCards, ...p.devCardsBoughtThisTurn].filter((c) => c === 'victoryPoint').length;
    if (vp !== victoryPoints(s, p.id)) throw new Error('VP mismatch');
    if (s.phase !== 'gameOver' && s.settings.mode === 'rush' && vp >= s.settings.victoryPoints) {
      throw new Error(`rush: ${p.id} has ${vp} VP but no game over`);
    }
  }
  if (s.players.filter((p) => p.hasLongestRoad).length > 1) throw new Error('two longest roads');
  if (s.players.filter((p) => p.hasLargestArmy).length > 1) throw new Error('two largest armies');
  for (const p of s.players) {
    if (p.hasLongestRoad && p.longestRoadLength < 5) throw new Error('longest road holder < 5');
    if (p.hasLargestArmy && p.playedKnights < 3) throw new Error('largest army holder < 3 knights');
  }
  if (s.phase === 'gameOver') {
    if (!s.winner) throw new Error('game over without winner');
    if (victoryPoints(s, s.winner) < s.settings.victoryPoints) throw new Error('winner below target');
  }
}

/** Make the next roll(s) come out as (d1, d2): a balanced deck holding only that pair. */
export function forceRoll(s: GameState, d1: number, d2: number): void {
  s.diceState = {
    mode: 'balanced',
    balanced: {
      deck: Array.from({ length: 20 }, () => [d1, d2] as [number, number]),
      recent: [],
      sevens: {},
      totalSevens: 0,
      rollers: [],
      sevenStreak: null,
    },
  };
}

/** Move the current classic turn to `main` with a forced non-7 roll that produces nothing special. */
export function rollTo(s: GameState, d1: number, d2: number): ActionResult {
  forceRoll(s, d1, d2);
  return act(s, cur(s), { type: 'rollDice' });
}

/** Tile ids with the given number token. */
export function tilesWithNumber(s: GameState, n: number): number[] {
  return s.board.tiles.filter((t) => t.number === n).map((t) => t.id);
}

/** A vertex of `tile` that touches no other tile with the same number (so payouts are unambiguous). */
export function soloVertex(s: GameState, tile: number): number {
  const t = s.board.tiles[tile];
  for (const v of t.vertices) {
    const others = s.board.vertices[v].tiles.filter((x) => x !== tile);
    if (others.every((o) => s.board.tiles[o].number !== t.number)) return v;
  }
  return t.vertices[0];
}
