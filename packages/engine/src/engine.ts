// The rules engine: createGame, applyAction, applySystem. Pure: the input state
// is never mutated; every call works on a deep copy (the immutable board is
// shared and the append-only log is copied shallowly — its entries are never
// mutated).
import {
  DEV_CARDS,
  RESOURCES,
  type Action,
  type ActionResult,
  type DevCard,
  type GameEvent,
  type GameSettings,
  type GameState,
  type PlayerColor,
  type PlayerId,
  type PlayerState,
  type Resource,
  type ResourceCounts,
  type SystemAction,
  type TileId,
  type TradeOffer,
} from './types';
import { generateBoard, tileResource } from './board';
import { randInt, seedFrom, shuffle } from './rng';
import { COSTS, addInto, canAfford, emptyCounts, isResource, normalizeCounts, subInto, totalCards } from './counts';
import { BANK_SIZE, DEV_DECK_COUNTS, PIECES, defaultSettings, validateSettings } from './settings';
import { newBalancedDice, rollBalanced, rollRandom } from './dice';
import {
  buildAccess,
  canConnectRoad,
  canMoveRobber,
  connectedRoadEdges,
  currentId,
  devPlayWindow,
  longestRoadLength,
  ownRoadAt,
  publicVictoryPoints,
  respondWindow,
  robberCandidates,
  robberTilesFor,
  tradeRatios,
  tradeWindow,
  vertexOpen,
  canRequestSpecialBuild,
  canVoteRoll,
  rushLocked,
} from './rules';

/** Max simultaneously open offers per proposer (anti-spam). */
export const MAX_OPEN_OFFERS = 5;

export class RuleError extends Error {}
function fail(msg: string): never {
  throw new RuleError(msg);
}

interface Tx {
  s: GameState;
  ev: GameEvent[];
  actor: PlayerId | null;
}

function emit(tx: Tx, e: GameEvent): void {
  tx.ev.push(e);
  const log = tx.s.log;
  const n = log.length ? log[log.length - 1].n + 1 : 1;
  log.push({ n, event: e });
}

/**
 * Deep copy of a GameState. The board is immutable and shared; the log array is
 * copied but its entries (never mutated) are shared. Explicit (rather than
 * structuredClone) because this runs on every action and is ~10× faster.
 */
export function cloneState(state: GameState): GameState {
  const s = state;
  const buildings: GameState['buildings'] = {};
  for (const k in s.buildings) buildings[k as unknown as number] = { ...s.buildings[k as unknown as number] };
  const bal = s.diceState.balanced;
  return {
    ...s,
    settings: { ...s.settings },
    players: s.players.map((p) => ({
      ...p,
      resources: { ...p.resources },
      devCards: [...p.devCards],
      devCardsBoughtThisTurn: [...p.devCardsBoughtThisTurn],
      stats: { ...p.stats, resourcesGained: { ...p.stats.resourcesGained } },
    })),
    bank: { ...s.bank },
    devDeck: [...s.devDeck],
    rng: [...s.rng],
    buildings,
    roads: { ...s.roads },
    setup: s.setup ? { ...s.setup } : null,
    dice: s.dice ? [s.dice[0], s.dice[1]] : null,
    diceState: {
      mode: s.diceState.mode,
      balanced: bal
        ? {
            deck: bal.deck.map((d) => [d[0], d[1]] as [number, number]),
            recent: [...bal.recent],
            sevens: { ...bal.sevens },
            totalSevens: bal.totalSevens,
            rollers: [...bal.rollers],
            sevenStreak: bal.sevenStreak ? { ...bal.sevenStreak } : null,
          }
        : null,
    },
    diceHistory: [...s.diceHistory],
    pendingDiscards: { ...s.pendingDiscards },
    freeRoads: { ...s.freeRoads },
    specialBuildQueue: [...s.specialBuildQueue],
    trades: s.trades.map(copyOffer),
    rush: s.rush
      ? {
          ...s.rush,
          robber: s.rush.robber ? { ...s.rush.robber, candidates: [...s.rush.robber.candidates] } : null,
          votes: [...s.rush.votes],
          devPlayedSinceRoll: { ...s.rush.devPlayedSinceRoll },
          boughtSinceRoll: Object.fromEntries(Object.entries(s.rush.boughtSinceRoll).map(([k, v]) => [k, [...v]])),
        }
      : null,
    log: s.log.slice(),
  };
}

function copyOffer(o: TradeOffer): TradeOffer {
  return { ...o, give: { ...o.give }, get: { ...o.get }, to: [...o.to], responses: { ...o.responses } };
}

// ── Victory points ───────────────────────────────────────────────────────────

/** Total points including hidden VP cards (bought ones count immediately). */
export function victoryPoints(state: GameState, player: PlayerId): number {
  const p = state.players.find((x) => x.id === player);
  if (!p) return 0;
  const vpCards =
    p.devCards.filter((c) => c === 'victoryPoint').length + p.devCardsBoughtThisTurn.filter((c) => c === 'victoryPoint').length;
  return publicVictoryPoints(state, player) + vpCards;
}

// ── createGame ───────────────────────────────────────────────────────────────

export interface CreateGameOptions {
  id: string;
  seed: number | string;
  settings: GameSettings;
  players: { id: PlayerId; name: string; color: PlayerColor }[];
}

function emptyStats() {
  return { resourcesGained: emptyCounts(), resourcesStolen: 0, resourcesLostToRobber: 0, devCardsBought: 0, tradesMade: 0 };
}

export function createGame(opts: CreateGameOptions): GameState {
  const settings = validateSettings(opts.settings ?? {}, defaultSettings(opts.settings?.mode ?? 'classic'));
  const n = opts.players.length;
  if (n < 2) throw new Error('Need at least 2 players');
  if (n > (settings.map === 'base' ? 4 : 6)) throw new Error(`Too many players for the ${settings.map} map`);
  if (new Set(opts.players.map((p) => p.id)).size !== n) throw new Error('Duplicate player ids');

  const rng = { rng: seedFrom(opts.seed) };
  const order = shuffle(rng, [...opts.players]);
  const board = generateBoard({ layout: settings.map, rng });
  const robber = board.tiles.find((t) => t.kind === 'desert')?.id ?? 0;
  const deck: DevCard[] = [];
  for (const c of DEV_CARDS) for (let i = 0; i < DEV_DECK_COUNTS[settings.map][c]; i++) deck.push(c);
  shuffle(rng, deck);
  const bankSize = BANK_SIZE[settings.map];

  const players: PlayerState[] = order.map((p, seat) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    seat,
    resources: emptyCounts(),
    devCards: [],
    devCardsBoughtThisTurn: [],
    playedKnights: 0,
    settlementsLeft: PIECES.settlements,
    citiesLeft: PIECES.cities,
    roadsLeft: PIECES.roads,
    hasLongestRoad: false,
    hasLargestArmy: false,
    longestRoadLength: 0,
    connected: true,
    stats: emptyStats(),
  }));

  return {
    id: opts.id,
    settings,
    board,
    players,
    bank: { brick: bankSize, lumber: bankSize, wool: bankSize, grain: bankSize, ore: bankSize },
    devDeck: deck,
    robber,
    buildings: {},
    roads: {},
    phase: 'setup',
    setup: { round: 1, step: 'settlement', lastSettlement: null },
    currentPlayer: 0,
    turn: 0,
    dice: null,
    diceState: { mode: settings.dice, balanced: settings.dice === 'balanced' ? newBalancedDice() : null },
    diceHistory: [],
    pendingDiscards: {},
    freeRoads: {},
    devCardPlayedThisTurn: false,
    specialBuildQueue: [],
    specialBuilder: null,
    returnPhase: null,
    trades: [],
    winner: null,
    rush:
      settings.mode === 'rush'
        ? { nextRobberSeat: 0, robber: null, votes: [], devPlayedSinceRoll: {}, boughtSinceRoll: {}, rolls: 0 }
        : null,
    log: [{ n: 1, event: { type: 'gameStarted' } }],
    actionCounter: 0,
    rng: rng.rng,
  };
}

// ── applyAction / applySystem ────────────────────────────────────────────────

export function applyAction(state: GameState, player: PlayerId, action: Action): ActionResult {
  const s = cloneState(state);
  const tx: Tx = { s, ev: [], actor: player };
  try {
    if (!action || typeof action !== 'object' || typeof (action as { type?: unknown }).type !== 'string') fail('Malformed action');
    const p = s.players.find((x) => x.id === player);
    if (!p) fail('Unknown player');
    if (s.phase === 'gameOver') fail('The game is over');
    dispatch(tx, p, action);
    afterAction(tx);
    s.actionCounter++;
    return { ok: true, state: s, events: tx.ev };
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, error: e.message, state, events: [] };
    throw e;
  }
}

export function applySystem(state: GameState, action: SystemAction): ActionResult {
  const s = cloneState(state);
  const tx: Tx = { s, ev: [], actor: null };
  try {
    if (!action || typeof action !== 'object') fail('Malformed action');
    switch (action.type) {
      case 'setConnected': {
        const p = s.players.find((x) => x.id === action.player);
        if (!p) fail('Unknown player');
        p.connected = !!action.connected;
        // Rush: a disconnect may mean every connected player has now voted.
        if (s.phase === 'rush' && s.rush && s.rush.votes.length > 0 && !rushRollBlocked(s) && allConnectedVoted(s)) {
          rushRoll(tx);
        }
        break;
      }
      case 'rushRoll':
        if (s.settings.mode !== 'rush' || s.phase !== 'rush') fail('Not a rush game in progress');
        if (rushRollBlocked(s)) fail('A discard or robber move is pending');
        rushRoll(tx);
        break;
      case 'expireTrade': {
        if (s.phase === 'gameOver') fail('The game is over');
        const i = s.trades.findIndex((t) => t.id === action.offerId);
        if (i < 0) fail('No such offer');
        s.trades.splice(i, 1);
        emit(tx, { type: 'tradeCancelled', offerId: action.offerId, reason: 'expired' });
        break;
      }
      default:
        fail('Unknown system action');
    }
    afterAction(tx);
    s.actionCounter++;
    return { ok: true, state: s, events: tx.ev };
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, error: e.message, state, events: [] };
    throw e;
  }
}

function intArg(v: unknown, max: number, what: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= max) fail(`Invalid ${what}`);
  return v;
}

function playerById(s: GameState, id: unknown): PlayerState {
  const p = s.players.find((x) => x.id === id);
  if (!p) fail('Unknown player');
  return p;
}

function dispatch(tx: Tx, p: PlayerState, a: Action): void {
  const { s } = tx;
  switch (a.type) {
    case 'placeSettlement':
      return placeSettlement(tx, p, intArg(a.vertex, s.board.vertices.length, 'vertex'));
    case 'placeRoad':
      return placeRoad(tx, p, intArg(a.edge, s.board.edges.length, 'edge'));
    case 'placeCity':
      return placeCity(tx, p, intArg(a.vertex, s.board.vertices.length, 'vertex'));
    case 'rollDice':
      return rollDiceAction(tx, p);
    case 'discard':
      return discard(tx, p, a.resources);
    case 'moveRobber':
      return moveRobber(tx, p, intArg(a.tile, s.board.tiles.length, 'tile'));
    case 'steal':
      return steal(tx, p, a.victim);
    case 'buyDevCard':
      return buyDevCard(tx, p);
    case 'playKnight':
      return playKnight(tx, p);
    case 'playRoadBuilding':
      return playRoadBuilding(tx, p);
    case 'playYearOfPlenty':
      return playYearOfPlenty(tx, p, a.resources);
    case 'playMonopoly':
      return playMonopoly(tx, p, a.resource);
    case 'bankTrade':
      return bankTrade(tx, p, a.give, a.get);
    case 'offerTrade':
      return offerTrade(tx, p, a);
    case 'respondTrade':
      return respondTrade(tx, p, a.offerId, a.response);
    case 'confirmTrade':
      return confirmTrade(tx, p, a.offerId, a.withPlayer);
    case 'cancelTrade':
      return cancelTrade(tx, p, a.offerId);
    case 'endTurn':
      return endTurn(tx, p);
    case 'requestSpecialBuild':
      return requestSpecialBuild(tx, p);
    case 'voteRoll':
      return voteRoll(tx, p);
    default:
      fail('Unknown action');
  }
}

/** Housekeeping after every successful action, then win detection. */
function afterAction(tx: Tx): void {
  const { s } = tx;
  if (s.phase === 'gameOver') return;
  // Free roads that can no longer be placed are dropped (rush; classic handled in placeRoad).
  if (s.phase === 'rush') {
    for (const pid of Object.keys(s.freeRoads)) {
      const p = s.players.find((x) => x.id === pid)!;
      if (s.freeRoads[pid] <= 0 || p.roadsLeft <= 0 || connectedRoadEdges(s, pid).length === 0) delete s.freeRoads[pid];
    }
  }
  checkWin(tx);
}

function checkWin(tx: Tx): void {
  const { s } = tx;
  if (s.phase === 'gameOver' || s.phase === 'setup') return;
  const target = s.settings.victoryPoints;
  if (s.settings.mode === 'rush') {
    const order = [...s.players].sort((a, b) => (a.id === tx.actor ? -1 : b.id === tx.actor ? 1 : a.seat - b.seat));
    const w = order.find((p) => victoryPoints(s, p.id) >= target);
    if (w) endGame(tx, w.id);
    return;
  }
  if (s.phase === 'specialBuild') return; // no winning outside your own turn
  const cur = s.players[s.currentPlayer];
  if (victoryPoints(s, cur.id) >= target) endGame(tx, cur.id);
}

function endGame(tx: Tx, winner: PlayerId): void {
  const { s } = tx;
  s.phase = 'gameOver';
  s.winner = winner;
  s.pendingDiscards = {};
  s.freeRoads = {};
  s.trades = [];
  s.returnPhase = null;
  s.specialBuilder = null;
  s.specialBuildQueue = [];
  if (s.rush) {
    s.rush.robber = null;
    s.rush.votes = [];
  }
  const points: Record<PlayerId, number> = {};
  for (const p of s.players) points[p.id] = victoryPoints(s, p.id);
  emit(tx, { type: 'gameOver', winner, points });
}

// ── Resources ────────────────────────────────────────────────────────────────

function pay(s: GameState, p: PlayerState, cost: ResourceCounts): void {
  if (!canAfford(p.resources, cost)) fail('Not enough resources');
  subInto(p.resources, cost);
  addInto(s.bank, cost);
}

// ── Building ─────────────────────────────────────────────────────────────────

function placeSettlement(tx: Tx, p: PlayerState, v: number): void {
  const { s } = tx;
  const acc = buildAccess(s, p.id).settlement;
  if (!acc) fail("You can't build a settlement now");
  if (p.settlementsLeft <= 0) fail('No settlements left');
  if (!vertexOpen(s, v)) fail('Too close to another building (or occupied)');
  if (acc !== 'setup' && !ownRoadAt(s, p.id, v)) fail('A settlement must touch one of your roads');
  if (acc === 'paid') pay(s, p, COSTS.settlement);
  s.buildings[v] = { owner: p.id, kind: 'settlement' };
  p.settlementsLeft--;
  emit(tx, { type: 'built', player: p.id, piece: 'settlement', at: v, free: acc === 'setup' });
  if (acc === 'setup') {
    const st = s.setup!;
    st.lastSettlement = v;
    st.step = 'road';
    if (st.round === 2) setupPayout(tx, p, v);
  }
  updateLongestRoad(tx);
}

function setupPayout(tx: Tx, p: PlayerState, v: number): void {
  const { s } = tx;
  const payouts: { tile: TileId; resource: Resource; count: number }[] = [];
  for (const t of s.board.vertices[v].tiles) {
    const res = tileResource(s.board.tiles[t].kind);
    if (!res || s.bank[res] <= 0) continue;
    s.bank[res]--;
    p.resources[res]++;
    p.stats.resourcesGained[res]++;
    payouts.push({ tile: t, resource: res, count: 1 });
  }
  emit(tx, { type: 'setupResources', player: p.id, payouts });
}

function placeRoad(tx: Tx, p: PlayerState, e: number): void {
  const { s } = tx;
  const acc = buildAccess(s, p.id).road;
  if (!acc) fail("You can't build a road now");
  if (p.roadsLeft <= 0) fail('No roads left');
  if (acc === 'setup') {
    const last = s.setup!.lastSettlement;
    if (s.roads[e] !== undefined) fail('That edge already has a road');
    if (last === null || !s.board.edges[e].vertices.includes(last)) fail('The road must touch the settlement you just placed');
  } else if (!canConnectRoad(s, p.id, e)) {
    fail(s.roads[e] !== undefined ? 'That edge already has a road' : 'A road must connect to your road or building');
  }
  if (acc === 'paid') pay(s, p, COSTS.road);
  if (acc === 'free') {
    s.freeRoads[p.id] = (s.freeRoads[p.id] ?? 0) - 1;
    if (s.freeRoads[p.id] <= 0) delete s.freeRoads[p.id];
  }
  s.roads[e] = p.id;
  p.roadsLeft--;
  emit(tx, { type: 'built', player: p.id, piece: 'road', at: e, free: acc !== 'paid' });
  updateLongestRoad(tx);
  if (acc === 'setup') advanceSetup(tx);
  else if (s.phase === 'roadBuilding') maybeEndRoadBuilding(tx, p);
}

function maybeEndRoadBuilding(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  if ((s.freeRoads[p.id] ?? 0) > 0 && p.roadsLeft > 0 && connectedRoadEdges(s, p.id).length > 0) return;
  delete s.freeRoads[p.id];
  s.phase = s.returnPhase ?? 'main';
  s.returnPhase = null;
}

function placeCity(tx: Tx, p: PlayerState, v: number): void {
  const { s } = tx;
  const acc = buildAccess(s, p.id).city;
  if (!acc) fail("You can't build a city now");
  if (p.citiesLeft <= 0) fail('No cities left');
  const b = s.buildings[v];
  if (!b || b.owner !== p.id || b.kind !== 'settlement') fail('A city must replace one of your settlements');
  pay(s, p, COSTS.city);
  b.kind = 'city';
  p.citiesLeft--;
  p.settlementsLeft++;
  emit(tx, { type: 'built', player: p.id, piece: 'city', at: v, free: false });
}

function advanceSetup(tx: Tx): void {
  const { s } = tx;
  const st = s.setup!;
  const n = s.players.length;
  st.step = 'settlement';
  st.lastSettlement = null;
  if (st.round === 1) {
    if (s.currentPlayer < n - 1) s.currentPlayer++;
    else st.round = 2;
    return;
  }
  if (s.currentPlayer > 0) {
    s.currentPlayer--;
    return;
  }
  // Setup complete.
  s.setup = null;
  if (s.settings.mode === 'rush') {
    s.phase = 'rush';
    s.turn = 1;
  } else {
    startTurn(tx, 0);
  }
}

function startTurn(tx: Tx, seat: number): void {
  const { s } = tx;
  s.currentPlayer = seat;
  s.turn++;
  s.phase = 'preRoll';
  s.dice = null;
  s.devCardPlayedThisTurn = false;
  s.returnPhase = null;
  s.specialBuilder = null;
  s.specialBuildQueue = [];
  emit(tx, { type: 'turnStarted', player: s.players[seat].id, turn: s.turn });
}

// ── Longest road / largest army ──────────────────────────────────────────────

function updateLongestRoad(tx: Tx): void {
  const { s } = tx;
  for (const p of s.players) p.longestRoadLength = longestRoadLength(s, p.id);
  const holder = s.players.find((p) => p.hasLongestRoad) ?? null;
  let next: PlayerState | null;
  if (
    holder &&
    holder.longestRoadLength >= 5 &&
    s.players.every((o) => o === holder || o.longestRoadLength <= holder.longestRoadLength)
  ) {
    next = holder;
  } else {
    const max = Math.max(...s.players.map((p) => p.longestRoadLength));
    const top = s.players.filter((p) => p.longestRoadLength === max);
    next = max >= 5 && top.length === 1 ? top[0] : null;
  }
  if (next === holder) return;
  if (holder) holder.hasLongestRoad = false;
  if (next) next.hasLongestRoad = true;
  emit(tx, { type: 'longestRoad', player: next?.id ?? null, length: next?.longestRoadLength ?? 0 });
}

function updateLargestArmy(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  if (p.playedKnights < 3 || p.hasLargestArmy) return;
  const holder = s.players.find((x) => x.hasLargestArmy);
  if (holder && p.playedKnights <= holder.playedKnights) return;
  if (holder) holder.hasLargestArmy = false;
  p.hasLargestArmy = true;
  emit(tx, { type: 'largestArmy', player: p.id, knights: p.playedKnights });
}

// ── Dice, production, sevens ─────────────────────────────────────────────────

function rollDiceAction(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  if (s.settings.mode !== 'classic') fail('In Rush the dice roll on a timer (vote to roll early)');
  if (s.phase !== 'preRoll' || currentId(s) !== p.id) fail("You can't roll now");
  resolveRoll(tx, p.id);
}

function rushRollBlocked(s: GameState): boolean {
  return Object.keys(s.pendingDiscards).length > 0 || !!s.rush?.robber;
}

function allConnectedVoted(s: GameState): boolean {
  const connected = s.players.filter((p) => p.connected);
  return connected.length > 0 && connected.every((p) => s.rush!.votes.includes(p.id));
}

function rushRoll(tx: Tx): void {
  const { s } = tx;
  resolveRoll(tx, s.players[s.rush!.nextRobberSeat].id);
}

function resolveRoll(tx: Tx, roller: PlayerId): void {
  const { s } = tx;
  const dice =
    s.diceState.mode === 'balanced' && s.diceState.balanced
      ? rollBalanced(s, s.diceState.balanced, roller, s.players.length)
      : rollRandom(s);
  s.dice = dice;
  const sum = dice[0] + dice[1];
  s.diceHistory.push(sum);
  emit(tx, { type: 'diceRolled', player: roller, dice: [dice[0], dice[1]] });

  if (s.rush) {
    s.rush.rolls++;
    s.rush.votes = [];
    s.rush.devPlayedSinceRoll = {};
    s.rush.boughtSinceRoll = {};
    for (const p of s.players) {
      p.devCards.push(...p.devCardsBoughtThisTurn);
      p.devCardsBoughtThisTurn = [];
    }
  }

  if (sum !== 7) {
    produce(tx, sum);
    if (s.settings.mode === 'classic') s.phase = 'main';
    return;
  }

  let mover: PlayerId;
  if (s.rush) {
    mover = s.players[s.rush.nextRobberSeat].id;
    s.rush.nextRobberSeat = (s.rush.nextRobberSeat + 1) % s.players.length;
  } else {
    mover = roller;
    s.returnPhase = 'main';
  }
  const owing: Record<PlayerId, number> = {};
  for (const p of s.players) {
    const t = totalCards(p.resources);
    if (t > s.settings.discardLimit) owing[p.id] = Math.floor(t / 2);
  }
  if (Object.keys(owing).length > 0) {
    s.pendingDiscards = owing;
    emit(tx, { type: 'discardRequired', players: { ...owing } });
    if (s.rush) s.rush.robber = { player: mover, step: 'move', candidates: [] };
    else s.phase = 'discard';
  } else {
    startRobber(tx, mover, 'seven');
  }
}

function produce(tx: Tx, sum: number): void {
  const { s } = tx;
  const owed: Record<Resource, { player: PlayerId; tile: TileId; count: number }[]> = {
    brick: [],
    lumber: [],
    wool: [],
    grain: [],
    ore: [],
  };
  const blocked: TileId[] = [];
  for (const t of s.board.tiles) {
    if (t.number !== sum) continue;
    if (t.id === s.robber) {
      blocked.push(t.id);
      continue;
    }
    const res = tileResource(t.kind);
    if (!res) continue;
    for (const v of t.vertices) {
      const b = s.buildings[v];
      if (!b) continue;
      const count = b.kind === 'city' ? 2 : 1;
      const prev = owed[res].find((o) => o.player === b.owner && o.tile === t.id);
      if (prev) prev.count += count;
      else owed[res].push({ player: b.owner, tile: t.id, count });
    }
  }
  const payouts: { player: PlayerId; tile: TileId; resource: Resource; count: number }[] = [];
  const shortages: Resource[] = [];
  for (const r of RESOURCES) {
    const list = owed[r];
    if (list.length === 0) continue;
    const total = list.reduce((a, o) => a + o.count, 0);
    if (total <= s.bank[r]) {
      for (const o of list) payouts.push({ ...o, resource: r });
      continue;
    }
    shortages.push(r);
    const owners = new Set(list.map((o) => o.player));
    if (owners.size === 1) {
      let left = s.bank[r];
      for (const o of list) {
        const c = Math.min(o.count, left);
        if (c <= 0) break;
        left -= c;
        payouts.push({ ...o, count: c, resource: r });
      }
    }
  }
  for (const po of payouts) {
    const p = s.players.find((x) => x.id === po.player)!;
    s.bank[po.resource] -= po.count;
    p.resources[po.resource] += po.count;
    p.stats.resourcesGained[po.resource] += po.count;
  }
  emit(tx, { type: 'resourcesProduced', payouts, blocked, shortages });
  for (const r of shortages) emit(tx, { type: 'bankShortage', resource: r });
}

function discard(tx: Tx, p: PlayerState, resources: unknown): void {
  const { s } = tx;
  const owed = s.pendingDiscards[p.id];
  if (owed === undefined) fail("You don't need to discard");
  const r = normalizeCounts(resources);
  if (!r) fail('Invalid resources');
  if (totalCards(r) !== owed) fail(`You must discard exactly ${owed} cards`);
  if (!canAfford(p.resources, r)) fail("You don't have those cards");
  subInto(p.resources, r);
  addInto(s.bank, r);
  delete s.pendingDiscards[p.id];
  p.stats.resourcesLostToRobber += owed;
  emit(tx, { type: 'discarded', player: p.id, resources: r, count: owed });
  if (Object.keys(s.pendingDiscards).length > 0) return;
  if (s.rush) startRobber(tx, s.rush.robber!.player, 'seven');
  else startRobber(tx, s.players[s.currentPlayer].id, 'seven');
}

// ── Robber ───────────────────────────────────────────────────────────────────

function startRobber(tx: Tx, mover: PlayerId, reason: 'seven' | 'knight'): void {
  const { s } = tx;
  if (robberTilesFor(s, mover).length === 0) {
    emit(tx, { type: 'friendlyRobberNoTiles', player: mover });
    endRobber(tx);
    return;
  }
  if (s.rush) s.rush.robber = { player: mover, step: 'move', candidates: [] };
  else s.phase = 'moveRobber';
  emit(tx, { type: 'robberTurn', player: mover, reason });
}

function endRobber(tx: Tx): void {
  const { s } = tx;
  if (s.rush) {
    s.rush.robber = null;
    return;
  }
  s.phase = s.returnPhase ?? 'main';
  s.returnPhase = null;
}

function moveRobber(tx: Tx, p: PlayerState, tile: number): void {
  const { s } = tx;
  if (!canMoveRobber(s, p.id)) fail("You can't move the robber now");
  if (tile === s.robber) fail('The robber must move to a different tile');
  if (!robberTilesFor(s, p.id).includes(tile)) fail('Friendly robber: that tile touches a player with fewer than 3 points');
  s.robber = tile;
  emit(tx, { type: 'robberMoved', player: p.id, tile });
  const cands = robberCandidates(s, p.id, tile);
  if (cands.length === 0) {
    emit(tx, { type: 'nothingToSteal', player: p.id });
    endRobber(tx);
  } else if (cands.length === 1) {
    stealFrom(tx, p, playerById(s, cands[0]));
    endRobber(tx);
  } else if (s.rush) {
    s.rush.robber = { player: p.id, step: 'steal', candidates: cands };
  } else {
    s.phase = 'steal';
  }
}

function steal(tx: Tx, p: PlayerState, victim: unknown): void {
  const { s } = tx;
  let cands: PlayerId[];
  if (s.rush) {
    const r = s.rush.robber;
    if (s.phase !== 'rush' || !r || r.player !== p.id || r.step !== 'steal' || Object.keys(s.pendingDiscards).length > 0) {
      fail("You can't steal now");
    }
    cands = r.candidates;
  } else {
    if (s.phase !== 'steal' || currentId(s) !== p.id) fail("You can't steal now");
    cands = robberCandidates(s, p.id, s.robber);
  }
  if (typeof victim !== 'string' || !cands.includes(victim)) fail('You can’t steal from that player');
  stealFrom(tx, p, playerById(s, victim));
  endRobber(tx);
}

function stealFrom(tx: Tx, thief: PlayerState, victim: PlayerState): void {
  const { s } = tx;
  const total = totalCards(victim.resources);
  if (total === 0) {
    emit(tx, { type: 'nothingToSteal', player: thief.id });
    return;
  }
  let idx = randInt(s, total);
  let res: Resource = 'brick';
  for (const r of RESOURCES) {
    if (idx < victim.resources[r]) {
      res = r;
      break;
    }
    idx -= victim.resources[r];
  }
  victim.resources[res]--;
  thief.resources[res]++;
  thief.stats.resourcesStolen++;
  victim.stats.resourcesLostToRobber++;
  emit(tx, { type: 'stolen', thief: thief.id, victim: victim.id, resource: res });
}

// ── Development cards ────────────────────────────────────────────────────────

function buyDevCard(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  if (!buildAccess(s, p.id).devCard) fail("You can't buy a development card now");
  if (s.devDeck.length === 0) fail('No development cards left');
  pay(s, p, COSTS.devCard);
  const card = s.devDeck.pop()!;
  p.devCardsBoughtThisTurn.push(card);
  if (s.rush) (s.rush.boughtSinceRoll[p.id] ??= []).push(card);
  p.stats.devCardsBought++;
  emit(tx, { type: 'devCardBought', player: p.id, card });
}

function beginDevPlay(tx: Tx, p: PlayerState, card: Exclude<DevCard, 'victoryPoint'>): void {
  const { s } = tx;
  if (!devPlayWindow(s, p.id)) {
    if (s.settings.mode === 'rush' && s.rush?.devPlayedSinceRoll[p.id]) fail('You already played a development card since the last roll');
    if (s.settings.mode === 'classic' && s.devCardPlayedThisTurn && currentId(s) === p.id) {
      fail('You already played a development card this turn');
    }
    fail("You can't play a development card now");
  }
  if (!p.devCards.includes(card)) {
    if (p.devCardsBoughtThisTurn.includes(card)) {
      fail(s.rush ? "Cards bought since the last roll can't be played yet" : "You can't play a card the turn you bought it");
    }
    fail("You don't have that card");
  }
}

function consumeDev(tx: Tx, p: PlayerState, card: Exclude<DevCard, 'victoryPoint'>): void {
  const { s } = tx;
  p.devCards.splice(p.devCards.indexOf(card), 1);
  if (s.rush) s.rush.devPlayedSinceRoll[p.id] = true;
  else s.devCardPlayedThisTurn = true;
  emit(tx, { type: 'devCardPlayed', player: p.id, card });
}

function playKnight(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  beginDevPlay(tx, p, 'knight');
  if (s.rush?.robber) fail('A robber move is already pending');
  consumeDev(tx, p, 'knight');
  p.playedKnights++;
  updateLargestArmy(tx, p);
  if (!s.rush) s.returnPhase = s.phase;
  startRobber(tx, p.id, 'knight');
}

function playRoadBuilding(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  beginDevPlay(tx, p, 'roadBuilding');
  if (p.roadsLeft <= 0) fail('No roads left');
  if (connectedRoadEdges(s, p.id).length === 0) fail('No place to build a road');
  consumeDev(tx, p, 'roadBuilding');
  s.freeRoads[p.id] = Math.min((s.freeRoads[p.id] ?? 0) + 2, p.roadsLeft);
  if (!s.rush) {
    s.returnPhase = s.phase;
    s.phase = 'roadBuilding';
  }
}

function playYearOfPlenty(tx: Tx, p: PlayerState, resources: unknown): void {
  const { s } = tx;
  beginDevPlay(tx, p, 'yearOfPlenty');
  if (!Array.isArray(resources) || resources.length !== 2 || !resources.every(isResource)) fail('Pick two resources');
  const [a, b] = resources as [Resource, Resource];
  const need = emptyCounts();
  need[a]++;
  need[b]++;
  if (!canAfford(s.bank, need)) fail("The bank doesn't have those resources");
  consumeDev(tx, p, 'yearOfPlenty');
  subInto(s.bank, need);
  addInto(p.resources, need);
  emit(tx, { type: 'yearOfPlenty', player: p.id, resources: [a, b] });
}

function playMonopoly(tx: Tx, p: PlayerState, resource: unknown): void {
  const { s } = tx;
  beginDevPlay(tx, p, 'monopoly');
  if (!isResource(resource)) fail('Pick a resource');
  consumeDev(tx, p, 'monopoly');
  const taken: Record<PlayerId, number> = {};
  let total = 0;
  for (const o of s.players) {
    if (o === p || o.resources[resource] === 0) continue;
    const n = o.resources[resource];
    o.resources[resource] = 0;
    p.resources[resource] += n;
    taken[o.id] = n;
    total += n;
  }
  emit(tx, { type: 'monopoly', player: p.id, resource, taken, total });
}

// ── Trading ──────────────────────────────────────────────────────────────────

function bankTrade(tx: Tx, p: PlayerState, giveIn: unknown, getIn: unknown): void {
  const { s } = tx;
  if (!tradeWindow(s, p.id)) fail("You can't trade now");
  const give = normalizeCounts(giveIn);
  const get = normalizeCounts(getIn);
  if (!give || !get) fail('Invalid resources');
  if (totalCards(give) === 0 || totalCards(get) === 0) fail('Pick what to give and what to get');
  if (RESOURCES.some((r) => give[r] > 0 && get[r] > 0)) fail("You can't get a resource you're giving");
  const ratios = tradeRatios(s, p.id);
  let units = 0;
  for (const r of RESOURCES) {
    if (give[r] % ratios[r] !== 0) fail(`${r} must be given in multiples of ${ratios[r]}`);
    units += give[r] / ratios[r];
  }
  if (units !== totalCards(get)) fail(`That gives ${units} card(s), not ${totalCards(get)}`);
  if (!canAfford(p.resources, give)) fail("You don't have those cards");
  if (!canAfford(s.bank, get)) fail("The bank doesn't have those cards");
  subInto(p.resources, give);
  addInto(s.bank, give);
  subInto(s.bank, get);
  addInto(p.resources, get);
  emit(tx, { type: 'bankTraded', player: p.id, give, get });
}

function offerTrade(tx: Tx, p: PlayerState, a: Extract<Action, { type: 'offerTrade' }>): void {
  const { s } = tx;
  const give = normalizeCounts(a.give);
  const get = normalizeCounts(a.get);
  if (!give || !get) fail('Invalid resources');
  if (totalCards(give) === 0 || totalCards(get) === 0) fail('Both sides of a trade must be non-empty');
  if (RESOURCES.some((r) => give[r] > 0 && get[r] > 0)) fail("You can't trade a resource for itself");
  let to: PlayerId[];
  let counterTo: string | null = null;
  if (a.counterTo !== undefined && a.counterTo !== null) {
    if (s.settings.mode === 'rush') fail('No counter-offers in Rush');
    if (!respondWindow(s, p.id)) fail("You can't trade now");
    const orig = s.trades.find((t) => t.id === a.counterTo);
    if (!orig) fail('That offer is no longer open');
    const cur = currentId(s)!;
    if (orig.from !== cur || orig.counterTo !== null) fail("You can only counter the current player's offer");
    if (!orig.to.includes(p.id)) fail('That offer was not made to you');
    to = [cur];
    counterTo = orig.id;
  } else {
    if (!tradeWindow(s, p.id)) fail("You can't offer a trade now");
    const others = s.players.filter((o) => o.id !== p.id).map((o) => o.id);
    if (a.to === undefined || a.to === null) to = others;
    else {
      if (!Array.isArray(a.to) || a.to.length === 0) fail('Pick who to trade with');
      const set = new Set(a.to);
      if (set.size !== a.to.length || a.to.some((x) => !others.includes(x))) fail('Invalid trade recipients');
      to = others.filter((x) => set.has(x));
    }
  }
  if (!canAfford(p.resources, give)) fail("You don't have those cards");
  if (s.trades.filter((t) => t.from === p.id).length >= MAX_OPEN_OFFERS) fail('Too many open offers');
  const offer: TradeOffer = {
    id: `t${s.actionCounter}`,
    from: p.id,
    give,
    get,
    to,
    responses: Object.fromEntries(to.map((x) => [x, 'pending' as const])),
    counterTo,
    createdAt: s.actionCounter,
  };
  s.trades.push(offer);
  emit(tx, { type: 'tradeOffered', offer: copyOffer(offer) });
}

function respondTrade(tx: Tx, p: PlayerState, offerId: unknown, response: unknown): void {
  const { s } = tx;
  const offer = s.trades.find((t) => t.id === offerId);
  if (!offer) fail('That offer is no longer open');
  if (!offer.to.includes(p.id)) fail('That offer was not made to you');
  if (!respondWindow(s, p.id)) fail("You can't trade now");
  // Rush: declining removes you from the offer for good.
  if (s.settings.mode === 'rush' && offer.responses[p.id] === 'declined') fail('You declined this offer');
  if (response === 'accept') {
    if (!canAfford(p.resources, offer.get)) fail("You don't have the cards for this trade");
    offer.responses[p.id] = 'accepted';
    emit(tx, { type: 'tradeResponded', offerId: offer.id, player: p.id, response: 'accepted' });
    // Accepting a counter-offer (made by its proposer, who already agreed) completes it.
    if (offer.counterTo !== null && s.settings.mode === 'classic') {
      const from = playerById(s, offer.from);
      if (!canAfford(from.resources, offer.give)) fail('They no longer have the cards for this trade');
      executeTrade(tx, offer, p);
    }
  } else if (response === 'decline') {
    offer.responses[p.id] = 'declined';
    emit(tx, { type: 'tradeResponded', offerId: offer.id, player: p.id, response: 'declined' });
    if (offer.to.every((x) => offer.responses[x] === 'declined')) {
      s.trades.splice(s.trades.indexOf(offer), 1);
      emit(tx, { type: 'tradeCancelled', offerId: offer.id, reason: 'declined' });
      closeCounters(tx, offer.id);
    }
  } else fail('Invalid response');
}

function confirmTrade(tx: Tx, p: PlayerState, offerId: unknown, withPlayer: unknown): void {
  const { s } = tx;
  const offer = s.trades.find((t) => t.id === offerId);
  if (!offer) fail('That offer is no longer open');
  if (offer.from !== p.id) fail('Not your offer');
  if (!respondWindow(s, p.id)) fail("You can't trade now");
  if (typeof withPlayer !== 'string' || offer.responses[withPlayer] !== 'accepted') fail('That player has not accepted');
  const other = playerById(s, withPlayer);
  if (!canAfford(p.resources, offer.give)) fail("You don't have the cards for this trade");
  if (!canAfford(other.resources, offer.get)) fail(`${other.name} doesn't have the cards for this trade`);
  executeTrade(tx, offer, other);
}

function executeTrade(tx: Tx, offer: TradeOffer, other: PlayerState): void {
  const { s } = tx;
  const from = playerById(s, offer.from);
  subInto(from.resources, offer.give);
  addInto(other.resources, offer.give);
  subInto(other.resources, offer.get);
  addInto(from.resources, offer.get);
  from.stats.tradesMade++;
  other.stats.tradesMade++;
  s.trades.splice(s.trades.indexOf(offer), 1);
  emit(tx, { type: 'tradeCompleted', offerId: offer.id, from: from.id, to: other.id, give: { ...offer.give }, get: { ...offer.get } });
  closeCounters(tx, offer.id);
}

/** Counter-offers answering a closed offer are closed with it. */
function closeCounters(tx: Tx, offerId: string): void {
  const s = tx.s;
  for (const t of s.trades.filter((o) => o.counterTo === offerId)) {
    s.trades.splice(s.trades.indexOf(t), 1);
    emit(tx, { type: 'tradeCancelled', offerId: t.id, reason: 'cancelled' });
  }
}

function cancelTrade(tx: Tx, p: PlayerState, offerId: unknown): void {
  const { s } = tx;
  const offer = s.trades.find((t) => t.id === offerId);
  if (!offer) fail('That offer is no longer open');
  if (offer.from !== p.id) fail('Not your offer');
  if (s.rush && rushLocked(s, p.id)) {
    fail(Object.keys(s.pendingDiscards).length > 0 ? 'Wait for the discards' : 'Finish your robber move first');
  }
  s.trades.splice(s.trades.indexOf(offer), 1);
  emit(tx, { type: 'tradeCancelled', offerId: offer.id, reason: 'cancelled' });
  closeCounters(tx, offer.id);
}

// ── Turn flow ────────────────────────────────────────────────────────────────

function mergeBought(s: GameState): void {
  for (const p of s.players) {
    if (p.devCardsBoughtThisTurn.length) {
      p.devCards.push(...p.devCardsBoughtThisTurn);
      p.devCardsBoughtThisTurn = [];
    }
  }
}

function endTurn(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  if (s.phase === 'specialBuild') {
    if (s.specialBuilder !== p.id) fail("It's not your special build");
    mergeBought(s);
    nextSpecialBuilder(tx);
    return;
  }
  if (s.settings.mode !== 'classic') fail('There are no turns in Rush');
  if (currentId(s) !== p.id) fail("It's not your turn");
  if (s.phase !== 'main') fail(s.phase === 'preRoll' ? 'Roll the dice first' : "You can't end your turn now");
  for (const t of s.trades) emit(tx, { type: 'tradeCancelled', offerId: t.id, reason: 'turnEnded' });
  s.trades = [];
  mergeBought(s);
  s.devCardPlayedThisTurn = false;
  s.dice = null;
  emit(tx, { type: 'turnEnded', player: p.id });
  if (s.specialBuildQueue.length > 0) {
    const n = s.players.length;
    const seatOf = (id: PlayerId) => s.players.find((x) => x.id === id)!.seat;
    s.specialBuildQueue.sort((a, b) => ((seatOf(a) - p.seat - 1 + n) % n) - ((seatOf(b) - p.seat - 1 + n) % n));
    nextSpecialBuilder(tx);
  } else {
    startTurn(tx, (s.currentPlayer + 1) % s.players.length);
  }
}

function nextSpecialBuilder(tx: Tx): void {
  const { s } = tx;
  const next = s.specialBuildQueue.shift();
  if (next) {
    s.specialBuilder = next;
    s.phase = 'specialBuild';
    emit(tx, { type: 'specialBuildStarted', player: next });
  } else {
    startTurn(tx, (s.currentPlayer + 1) % s.players.length);
  }
}

function requestSpecialBuild(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  if (!canRequestSpecialBuild(s, p.id)) {
    if (s.settings.map !== 'extended' || s.settings.mode !== 'classic') fail('Special build is only on the extended map');
    if (s.specialBuildQueue.includes(p.id)) fail('You already requested a special build');
    fail("You can't request a special build now");
  }
  s.specialBuildQueue.push(p.id);
  emit(tx, { type: 'specialBuildRequested', player: p.id });
}

function voteRoll(tx: Tx, p: PlayerState): void {
  const { s } = tx;
  if (!canVoteRoll(s, p.id)) {
    if (s.settings.mode !== 'rush') fail('Voting to roll is only in Rush');
    if (s.rush?.votes.includes(p.id)) fail('You already voted');
    fail("You can't vote to roll now");
  }
  s.rush!.votes.push(p.id);
  const needed = Math.max(1, s.players.filter((x) => x.connected).length);
  emit(tx, { type: 'rollVoted', player: p.id, votes: s.rush!.votes.length, needed });
  if (allConnectedVoted(s)) rushRoll(tx);
}

