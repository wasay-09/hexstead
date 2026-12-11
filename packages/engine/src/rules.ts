// Placement / permission / robber / trade-ratio logic shared by the engine
// (over GameState) and the web client (over GameView). Everything here is
// written against the minimal structural interface `RulesCtx`, which both
// GameState and GameView satisfy.
import {
  RESOURCES,
  type Board,
  type DevCard,
  type EdgeId,
  type GameSettings,
  type GameState,
  type GameView,
  type Phase,
  type PlayerId,
  type Resource,
  type ResourceCounts,
  type RushState,
  type SetupState,
  type TileId,
  type TradeOffer,
  type VertexId,
} from './types';
import { COSTS, canAfford, totalCards } from './counts';

export interface CtxPlayer {
  id: PlayerId;
  seat: number;
  roadsLeft: number;
  settlementsLeft: number;
  citiesLeft: number;
  hasLongestRoad: boolean;
  hasLargestArmy: boolean;
  playedKnights: number;
  connected: boolean;
}

/** The subset of GameState / GameView the shared rules need. */
export interface RulesCtx {
  settings: GameSettings;
  board: Board;
  players: CtxPlayer[];
  robber: TileId;
  buildings: Record<VertexId, { owner: PlayerId; kind: 'settlement' | 'city' }>;
  roads: Record<EdgeId, PlayerId>;
  phase: Phase;
  setup: SetupState | null;
  currentPlayer: number;
  pendingDiscards: Record<PlayerId, number>;
  freeRoads: Record<PlayerId, number>;
  devCardPlayedThisTurn: boolean;
  specialBuildQueue: PlayerId[];
  specialBuilder: PlayerId | null;
  rush: RushState | null;
  trades: TradeOffer[];
  winner: PlayerId | null;
  bank: ResourceCounts | null;
}

export interface HandLike {
  resources: ResourceCounts;
  devCards: DevCard[];
  devCardsBoughtThisTurn: DevCard[];
}

// ── Accessors that paper over GameState vs GameView ──────────────────────────

function isView(ctx: RulesCtx): ctx is RulesCtx & GameView {
  return 'hand' in ctx && 'me' in ctx;
}

/** The player's private hand if known in this context (always for GameState; only `me` for a view). */
export function handOf(ctx: RulesCtx, pid: PlayerId): HandLike | null {
  if (isView(ctx)) return ctx.me === pid ? ctx.hand : null;
  return (ctx as unknown as GameState).players.find((p) => p.id === pid) ?? null;
}

export function playerOf(ctx: RulesCtx, pid: PlayerId): CtxPlayer | undefined {
  return ctx.players.find((p) => p.id === pid);
}

export function cardCountOf(ctx: RulesCtx, pid: PlayerId): number {
  const p = playerOf(ctx, pid) as unknown as { resourceCount?: number; resources?: ResourceCounts } | undefined;
  if (!p) return 0;
  if (typeof p.resourceCount === 'number') return p.resourceCount;
  return p.resources ? totalCards(p.resources) : 0;
}

export function devDeckCountOf(ctx: RulesCtx): number {
  const c = ctx as unknown as { devDeckCount?: number; devDeck?: DevCard[] };
  return typeof c.devDeckCount === 'number' ? c.devDeckCount : (c.devDeck?.length ?? 0);
}

export function currentId(ctx: RulesCtx): PlayerId | null {
  return ctx.players[ctx.currentPlayer]?.id ?? null;
}

function anyPending(rec: Record<string, number>): boolean {
  for (const k in rec) if (rec[k] > 0) return true;
  return false;
}

/** Rush: the player can't act freely (a discard is pending for anyone, or they must move the robber). */
export function rushLocked(ctx: RulesCtx, pid: PlayerId): boolean {
  if (ctx.phase !== 'rush') return true;
  if (anyPending(ctx.pendingDiscards)) return true;
  return ctx.rush?.robber?.player === pid;
}

function over(ctx: RulesCtx): boolean {
  return ctx.phase === 'gameOver' || ctx.winner !== null;
}

// ── Victory points (public part) ─────────────────────────────────────────────

/** Points visible to everyone: buildings + Longest Road + Largest Army (no hidden VP cards). */
export function publicVictoryPoints(ctx: RulesCtx, pid: PlayerId): number {
  let vp = 0;
  for (const k in ctx.buildings) {
    const b = ctx.buildings[k];
    if (b.owner === pid) vp += b.kind === 'city' ? 2 : 1;
  }
  const p = playerOf(ctx, pid);
  if (p?.hasLongestRoad) vp += 2;
  if (p?.hasLargestArmy) vp += 2;
  return vp;
}

// ── Build permissions ────────────────────────────────────────────────────────

export type Access = 'setup' | 'paid' | 'free' | null;
export interface BuildAccess {
  settlement: Access;
  road: Access;
  city: Access;
  devCard: boolean;
}
const NO_ACCESS: BuildAccess = { settlement: null, road: null, city: null, devCard: false };
const ALL_PAID: BuildAccess = { settlement: 'paid', road: 'paid', city: 'paid', devCard: true };

/** What the player may build right now and how it's paid (ignores cost & pieces). */
export function buildAccess(ctx: RulesCtx, pid: PlayerId): BuildAccess {
  if (over(ctx) || !playerOf(ctx, pid)) return NO_ACCESS;
  const isCur = currentId(ctx) === pid;
  switch (ctx.phase) {
    case 'setup':
      if (!isCur || !ctx.setup) return NO_ACCESS;
      return ctx.setup.step === 'settlement' ? { ...NO_ACCESS, settlement: 'setup' } : { ...NO_ACCESS, road: 'setup' };
    case 'main':
      return isCur ? ALL_PAID : NO_ACCESS;
    case 'roadBuilding':
      return isCur && (ctx.freeRoads[pid] ?? 0) > 0 ? { ...NO_ACCESS, road: 'free' } : NO_ACCESS;
    case 'specialBuild':
      return ctx.specialBuilder === pid ? ALL_PAID : NO_ACCESS;
    case 'rush':
      if (rushLocked(ctx, pid)) return NO_ACCESS;
      return { ...ALL_PAID, road: (ctx.freeRoads[pid] ?? 0) > 0 ? 'free' : 'paid' };
    default:
      return NO_ACCESS;
  }
}

// ── Placement geometry ───────────────────────────────────────────────────────

/** Empty vertex with no building on any neighbouring vertex. */
export function vertexOpen(ctx: RulesCtx, v: VertexId): boolean {
  const vx = ctx.board.vertices[v];
  if (!vx || ctx.buildings[v]) return false;
  for (const n of vx.neighbors) if (ctx.buildings[n]) return false;
  return true;
}

export function ownRoadAt(ctx: RulesCtx, pid: PlayerId, v: VertexId): boolean {
  for (const e of ctx.board.vertices[v].edges) if (ctx.roads[e] === pid) return true;
  return false;
}

/**
 * Normal road rule (ignores permission/pieces): the edge is empty and one end
 * is the player's own building, or is free of opponent buildings and has
 * another of the player's roads.
 */
export function canConnectRoad(ctx: RulesCtx, pid: PlayerId, e: EdgeId): boolean {
  const edge = ctx.board.edges[e];
  if (!edge || ctx.roads[e] !== undefined) return false;
  for (const v of edge.vertices) {
    const b = ctx.buildings[v];
    if (b) {
      if (b.owner === pid) return true;
      continue; // can't extend through an opponent's building
    }
    for (const e2 of ctx.board.vertices[v].edges) if (e2 !== e && ctx.roads[e2] === pid) return true;
  }
  return false;
}

/** All edges where the player could connect a road under the normal rule. */
export function connectedRoadEdges(ctx: RulesCtx, pid: PlayerId): EdgeId[] {
  const out: EdgeId[] = [];
  for (const edge of ctx.board.edges) if (canConnectRoad(ctx, pid, edge.id)) out.push(edge.id);
  return out;
}

/**
 * Vertices where `player` may place a settlement right now (permission, pieces,
 * distance rule, and — outside setup — an adjoining own road). Cost is NOT
 * checked (see whatCanIDo / canAfford).
 */
export function legalSettlementVertices(view: RulesCtx, player: PlayerId): VertexId[] {
  const acc = buildAccess(view, player).settlement;
  const p = playerOf(view, player);
  if (!acc || !p || p.settlementsLeft <= 0) return [];
  const out: VertexId[] = [];
  for (const v of view.board.vertices) {
    if (!vertexOpen(view, v.id)) continue;
    if (acc !== 'setup' && !ownRoadAt(view, player, v.id)) continue;
    out.push(v.id);
  }
  return out;
}

/**
 * Edges where `player` may place a road right now: in setup only edges touching
 * the settlement just placed; otherwise the normal connection rule (also used for
 * Road Building's free roads). Cost is NOT checked.
 */
export function legalRoadEdges(view: RulesCtx, player: PlayerId): EdgeId[] {
  const acc = buildAccess(view, player).road;
  const p = playerOf(view, player);
  if (!acc || !p || p.roadsLeft <= 0) return [];
  if (acc === 'setup') {
    const v = view.setup?.lastSettlement;
    if (v === null || v === undefined) return [];
    return view.board.vertices[v].edges.filter((e) => view.roads[e] === undefined);
  }
  return connectedRoadEdges(view, player);
}

/** Own settlements that may be upgraded right now (permission + city pieces; cost not checked). */
export function legalCityVertices(view: RulesCtx, player: PlayerId): VertexId[] {
  const acc = buildAccess(view, player).city;
  const p = playerOf(view, player);
  if (!acc || !p || p.citiesLeft <= 0) return [];
  const out: VertexId[] = [];
  for (const k in view.buildings) {
    const b = view.buildings[k];
    if (b.owner === player && b.kind === 'settlement') out.push(Number(k));
  }
  return out.sort((a, b) => a - b);
}

// ── Robber ───────────────────────────────────────────────────────────────────

export function canMoveRobber(ctx: RulesCtx, pid: PlayerId): boolean {
  if (over(ctx)) return false;
  if (ctx.phase === 'moveRobber') return currentId(ctx) === pid;
  if (ctx.phase === 'rush') {
    const r = ctx.rush?.robber;
    return !!r && r.player === pid && r.step === 'move' && !anyPending(ctx.pendingDiscards);
  }
  return false;
}

function protectedByFriendlyRobber(ctx: RulesCtx, mover: PlayerId, owner: PlayerId): boolean {
  return ctx.settings.friendlyRobber && owner !== mover && publicVictoryPoints(ctx, owner) < 3;
}

/** Tiles the mover could put the robber on (ignores whose move it is). */
export function robberTilesFor(ctx: RulesCtx, mover: PlayerId): TileId[] {
  const out: TileId[] = [];
  for (const t of ctx.board.tiles) {
    if (t.id === ctx.robber) continue;
    let ok = true;
    for (const v of t.vertices) {
      const b = ctx.buildings[v];
      if (b && protectedByFriendlyRobber(ctx, mover, b.owner)) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(t.id);
  }
  return out;
}

/** Tiles `player` may move the robber to right now (friendly robber aware); [] if it's not their move. */
export function legalRobberTiles(view: RulesCtx, player: PlayerId): TileId[] {
  return canMoveRobber(view, player) ? robberTilesFor(view, player) : [];
}

/** Players `player` could steal from with the robber on `tile` (seat order). */
export function robberCandidates(view: RulesCtx, player: PlayerId, tile: TileId): PlayerId[] {
  const t = view.board.tiles[tile];
  if (!t) return [];
  const owners = new Set<PlayerId>();
  for (const v of t.vertices) {
    const b = view.buildings[v];
    if (b && b.owner !== player) owners.add(b.owner);
  }
  return view.players
    .filter((p) => owners.has(p.id))
    .filter((p) => cardCountOf(view, p.id) > 0)
    .filter((p) => !protectedByFriendlyRobber(view, player, p.id))
    .map((p) => p.id);
}

// ── Trading ──────────────────────────────────────────────────────────────────

/** Bank ratio per resource for the player (4, 3 with a generic port, 2 with that resource's port). */
export function tradeRatios(view: RulesCtx, player: PlayerId): Record<Resource, number> {
  const r: Record<Resource, number> = { brick: 4, lumber: 4, wool: 4, grain: 4, ore: 4 };
  for (const k in view.buildings) {
    if (view.buildings[k].owner !== player) continue;
    const port = view.board.vertices[Number(k)]?.port;
    if (!port) continue;
    if (port === 'generic') {
      for (const res of RESOURCES) r[res] = Math.min(r[res], 3);
    } else r[port] = 2;
  }
  return r;
}

/** May the player initiate trades (bank trades, new offers, confirm) right now? */
export function tradeWindow(ctx: RulesCtx, pid: PlayerId): boolean {
  if (over(ctx) || !playerOf(ctx, pid)) return false;
  if (ctx.settings.mode === 'rush') return ctx.phase === 'rush' && !rushLocked(ctx, pid);
  return ctx.phase === 'main' && currentId(ctx) === pid;
}

/** May the player respond to / counter offers right now? */
export function respondWindow(ctx: RulesCtx, pid: PlayerId): boolean {
  if (over(ctx) || !playerOf(ctx, pid)) return false;
  if (ctx.settings.mode === 'rush') return ctx.phase === 'rush' && !rushLocked(ctx, pid);
  return ctx.phase === 'main';
}

// ── Development cards ────────────────────────────────────────────────────────

/** Timing allows a dev card play (classic: current player, preRoll/main, none this turn; rush: one per roll). */
export function devPlayWindow(ctx: RulesCtx, pid: PlayerId): boolean {
  if (over(ctx) || !playerOf(ctx, pid)) return false;
  if (ctx.settings.mode === 'rush') {
    return ctx.phase === 'rush' && !rushLocked(ctx, pid) && !ctx.rush?.devPlayedSinceRoll[pid];
  }
  return (ctx.phase === 'preRoll' || ctx.phase === 'main') && currentId(ctx) === pid && !ctx.devCardPlayedThisTurn;
}

/** Whether the player can play `card` right now (needs their hand: always true for GameState, only `me` for a view). */
export function canPlayDevCard(view: RulesCtx, player: PlayerId, card: DevCard): boolean {
  if (card === 'victoryPoint') return false;
  if (!devPlayWindow(view, player)) return false;
  const hand = handOf(view, player);
  if (!hand || !hand.devCards.includes(card)) return false;
  switch (card) {
    case 'knight':
      return view.settings.mode !== 'rush' || !view.rush?.robber;
    case 'roadBuilding': {
      const p = playerOf(view, player)!;
      return p.roadsLeft > 0 && connectedRoadEdges(view, player).length > 0;
    }
    case 'yearOfPlenty':
      return view.bank === null || totalCards(view.bank) >= 2;
    case 'monopoly':
      return true;
  }
  return false;
}

// ── Longest road ─────────────────────────────────────────────────────────────

/**
 * Longest simple path (no edge reused) through the player's roads that never
 * passes *through* a vertex holding an opponent's building (it may end there).
 */
export function longestRoadLength(ctx: RulesCtx, pid: PlayerId): number {
  const { board, roads, buildings } = ctx;
  const starts = new Set<VertexId>();
  for (const k in roads) {
    if (roads[k] !== pid) continue;
    const [a, b] = board.edges[Number(k)].vertices;
    starts.add(a);
    starts.add(b);
  }
  if (starts.size === 0) return 0;
  const used = new Set<EdgeId>();
  const blocked = (v: VertexId) => {
    const b = buildings[v];
    return !!b && b.owner !== pid;
  };
  const dfs = (v: VertexId): number => {
    let best = 0;
    for (const e of board.vertices[v].edges) {
      if (roads[e] !== pid || used.has(e)) continue;
      const [a, b] = board.edges[e].vertices;
      const w = a === v ? b : a;
      used.add(e);
      const len = 1 + (blocked(w) ? 0 : dfs(w));
      used.delete(e);
      if (len > best) best = len;
    }
    return best;
  };
  let best = 0;
  for (const v of starts) best = Math.max(best, dfs(v));
  return best;
}

// ── "What can I do" for the UI ───────────────────────────────────────────────

export interface WhatCanIDo {
  canRoll: boolean;
  canEndTurn: boolean;
  canBuildRoad: boolean;
  canBuildSettlement: boolean;
  canBuildCity: boolean;
  canBuyDevCard: boolean;
  canBankTrade: boolean;
  canOfferTrade: boolean;
  canRequestSpecialBuild: boolean;
  canVoteRoll: boolean;
}

const SPECIAL_BUILD_REQUEST_PHASES: Phase[] = ['preRoll', 'main', 'discard', 'moveRobber', 'steal', 'roadBuilding'];

export function canRequestSpecialBuild(ctx: RulesCtx, pid: PlayerId): boolean {
  if (over(ctx) || !playerOf(ctx, pid)) return false;
  return (
    ctx.settings.mode === 'classic' &&
    ctx.settings.map === 'extended' &&
    currentId(ctx) !== pid &&
    SPECIAL_BUILD_REQUEST_PHASES.includes(ctx.phase) &&
    !ctx.specialBuildQueue.includes(pid)
  );
}

export function canVoteRoll(ctx: RulesCtx, pid: PlayerId): boolean {
  if (over(ctx) || !playerOf(ctx, pid)) return false;
  return (
    ctx.settings.mode === 'rush' &&
    ctx.phase === 'rush' &&
    !anyPending(ctx.pendingDiscards) &&
    !ctx.rush?.robber &&
    !ctx.rush?.votes.includes(pid)
  );
}

/** Button enablement for the UI. Affordability uses the hand, so only `me` gets meaningful results from a view. */
export function whatCanIDo(view: RulesCtx, player: PlayerId): WhatCanIDo {
  const hand = handOf(view, player);
  const acc = buildAccess(view, player);
  const isCur = currentId(view) === player;
  const afford = (cost: ResourceCounts) => !!hand && canAfford(hand.resources, cost);
  const payable = (a: Access, cost: ResourceCounts) => a === 'setup' || a === 'free' || (a === 'paid' && afford(cost));
  const ratios = tradeRatios(view, player);
  const bank = view.bank;
  const canBankTrade =
    tradeWindow(view, player) &&
    !!hand &&
    RESOURCES.some(
      (give) => hand.resources[give] >= ratios[give] && (bank === null || RESOURCES.some((get) => get !== give && bank[get] > 0)),
    );
  return {
    canRoll: !over(view) && view.settings.mode === 'classic' && view.phase === 'preRoll' && isCur,
    canEndTurn:
      !over(view) && ((view.phase === 'main' && isCur) || (view.phase === 'specialBuild' && view.specialBuilder === player)),
    canBuildRoad: payable(acc.road, COSTS.road) && legalRoadEdges(view, player).length > 0,
    canBuildSettlement: payable(acc.settlement, COSTS.settlement) && legalSettlementVertices(view, player).length > 0,
    canBuildCity: payable(acc.city, COSTS.city) && legalCityVertices(view, player).length > 0,
    canBuyDevCard: acc.devCard && devDeckCountOf(view) > 0 && afford(COSTS.devCard),
    canBankTrade,
    canOfferTrade: tradeWindow(view, player) && !!hand && totalCards(hand.resources) > 0,
    canRequestSpecialBuild: canRequestSpecialBuild(view, player),
    canVoteRoll: canVoteRoll(view, player),
  };
}
