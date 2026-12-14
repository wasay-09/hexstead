// Computer players. `botAction(view, level, rng)` decides ONE next action for
// `view.me` from the redacted per-player view only (no hidden hands, no dev deck).
// It returns null when the bot has nothing to do right now (e.g. it waits for
// answers to its own trade offer: the server cancels unanswered bot offers).
//
// easy   pip-weighted random setup, builds whatever it can afford in random order,
//        no trades, random-ish bandit, rarely plays development cards.
// medium setup by pips + diversity + harbours; build priority city > homestead >
//        dev card > useful road; bank/harbour trades toward the next build; Ranger
//        when the bandit sits on its land or for Largest Patrol; accepts fair offers
//        that give it what it needs.
// hard   medium + resource scarcity, road planning (expansion and longest road),
//        bandit on the leader, card-counting for Corner the Market, smarter Good
//        Harvest and discards, asks other players for 1:1 trades, special build
//        phase on the big island, builds continuously and votes to roll in Rush.
import {
  RESOURCES,
  type Action,
  type BotLevel,
  type DevCard,
  type EdgeId,
  type GameEvent,
  type GameView,
  type PlayerId,
  type Resource,
  type ResourceCounts,
  type TradeOffer,
  type VertexId,
} from './types';
import { COSTS, canAfford, counts, emptyCounts, totalCards } from './counts';
import { nextRandom, shuffle, type Rng } from './rng';
import { tileResource } from './board';
import { BANK_SIZE } from './settings';
import {
  buildAccess,
  canMoveRobber,
  canPlayDevCard,
  canRequestSpecialBuild,
  canVoteRoll,
  connectedRoadEdges,
  currentId,
  devPlayWindow,
  legalRoadEdges,
  legalRobberTiles,
  legalSettlementVertices,
  longestRoadLength,
  ownRoadAt,
  respondWindow,
  robberCandidates,
  rushLocked,
  tradeRatios,
  tradeWindow,
  vertexOpen,
} from './rules';
import {
  greedyDiscard,
  pick,
  pickBest,
  pickRichest,
  pickRobberTile,
  pipsOf,
  planRoad,
  setupRoadToward,
  vertexPips,
  vertexResources,
} from './strategy';
import { MAX_OPEN_OFFERS } from './engine';

export type { BotLevel } from './types';

type Target = 'city' | 'settlement' | 'devCard' | 'road';

interface Bot {
  v: GameView;
  me: PlayerId;
  level: BotLevel;
  rng: Rng;
  /** Full private hand. */
  hand: ResourceCounts;
  /** Hand minus cards promised to offers we accepted. */
  avail: ResourceCounts;
  /** Bank (estimated from the log when hidden). */
  bank: ResourceCounts;
  /** Pips per resource I collect (settlement 1×, city 2×). */
  prod: ResourceCounts;
  /** Board-wide weight per resource: >1 when the resource is scarce. */
  scarcity: ResourceCounts;
  cache: Map<string, unknown>;
}

/** Decide one action for `view.me`, or null when there is nothing to do right now. */
export function botAction(view: GameView, level: BotLevel, rng: Rng): Action | null {
  const me = view.me;
  if (!me || !view.hand || view.phase === 'gameOver' || view.winner) return null;
  const b = makeBot(view, me, level, rng);
  return decide(b);
}

// ── context ──────────────────────────────────────────────────────────────────

function makeBot(v: GameView, me: PlayerId, level: BotLevel, rng: Rng): Bot {
  const hand = { ...v.hand!.resources };
  const avail = { ...hand };
  // Cards promised to offers we accepted stay reserved until the offer closes.
  for (const t of v.trades) {
    if (t.from !== me && t.responses[me] === 'accepted') for (const r of RESOURCES) avail[r] = Math.max(0, avail[r] - t.get[r]);
  }
  const prod = emptyCounts();
  for (const k in v.buildings) {
    const bd = v.buildings[k];
    if (bd.owner !== me) continue;
    for (const t of v.board.vertices[Number(k)].tiles) {
      const tile = v.board.tiles[t];
      const r = tileResource(tile.kind);
      if (r) prod[r] += pipsOf(tile.number) * (bd.kind === 'city' ? 2 : 1);
    }
  }
  const total = emptyCounts();
  for (const t of v.board.tiles) {
    const r = tileResource(t.kind);
    if (r) total[r] += pipsOf(t.number);
  }
  const avg = RESOURCES.reduce((a, r) => a + total[r], 0) / RESOURCES.length;
  const scarcity = emptyCounts();
  for (const r of RESOURCES) scarcity[r] = Math.min(1.5, Math.max(0.7, avg / Math.max(1, total[r])));
  return { v, me, level, rng, hand, avail, bank: v.bank ? { ...v.bank } : bankFromLog(v), prod, scarcity, cache: new Map() };
}

const chance = (b: Bot, p: number) => nextRandom(b.rng) < p;
const isCur = (b: Bot) => currentId(b.v) === b.me;
const myPlayer = (b: Bot) => b.v.players.find((p) => p.id === b.me)!;

function decide(b: Bot): Action | null {
  const v = b.v;
  const me = b.me;
  // 1. Discards come first (classic discard phase, or the Rush lock).
  const owed = v.pendingDiscards[me];
  if (owed !== undefined && owed > 0) return { type: 'discard', resources: chooseDiscard(b, owed) };
  // 2. Setup.
  if (v.phase === 'setup') {
    if (!isCur(b) || !v.setup) return null;
    return v.setup.step === 'settlement' ? setupSettlement(b) : setupRoad(b);
  }
  // 3. Robber move / steal.
  if (canMoveRobber(v, me)) {
    const t = chooseRobberTile(b);
    if (t !== undefined) return { type: 'moveRobber', tile: t };
  }
  if (v.phase === 'steal' && isCur(b)) {
    const victim = chooseVictim(b, robberCandidates(v, me, v.robber));
    if (victim) return { type: 'steal', victim };
  }
  if (v.phase === 'rush' && v.rush?.robber?.player === me && v.rush.robber.step === 'steal') {
    const victim = chooseVictim(b, v.rush.robber.candidates);
    if (victim) return { type: 'steal', victim };
  }

  if (v.settings.mode === 'rush') return v.phase === 'rush' ? rushStep(b) : null;

  // 4. Classic.
  switch (v.phase) {
    case 'roadBuilding':
      if (!isCur(b)) return answerOffers(b) ?? requestSpecial(b);
      return freeRoad(b);
    case 'preRoll':
      if (!isCur(b)) return requestSpecial(b);
      return devStep(b, true) ?? { type: 'rollDice' };
    case 'main': {
      const ans = answerOffers(b);
      if (ans) return ans;
      if (!isCur(b)) return requestSpecial(b);
      const own = ownOffers(b);
      if (own === 'wait') return null;
      if (own) return own;
      return devStep(b, false) ?? buildStep(b, { trades: true }) ?? { type: 'endTurn' };
    }
    case 'specialBuild':
      if (v.specialBuilder !== me) return null;
      return buildStep(b, { trades: false }) ?? { type: 'endTurn' };
    case 'discard':
    case 'moveRobber':
    case 'steal':
      return isCur(b) ? null : requestSpecial(b);
    default:
      return null;
  }
}

function rushStep(b: Bot): Action | null {
  const v = b.v;
  if (rushLocked(v, b.me)) return null;
  if ((v.freeRoads[b.me] ?? 0) > 0) {
    const r = freeRoad(b);
    if (r) return r;
  }
  const ans = answerOffers(b);
  if (ans) return ans;
  const own = ownOffers(b);
  if (own === 'wait') return null;
  if (own) return own;
  const act = devStep(b, false) ?? buildStep(b, { trades: true });
  if (act) return act;
  if (b.level !== 'easy' && canVoteRoll(v, b.me)) return { type: 'voteRoll' };
  return null;
}

// ── evaluation ───────────────────────────────────────────────────────────────

/** How much a settlement on `v` is worth to this bot. */
function spotValue(b: Bot, v: VertexId): number {
  const key = `spot:${v}`;
  const hit = b.cache.get(key);
  if (hit !== undefined) return hit as number;
  const ctx = b.v;
  let val = 0;
  if (b.level === 'easy') val = vertexPips(ctx, v);
  else {
    const kinds = new Set<Resource>();
    for (const t of ctx.board.vertices[v].tiles) {
      const tile = ctx.board.tiles[t];
      const r = tileResource(tile.kind);
      if (!r || tile.number === null) continue;
      let w = 1;
      if (b.prod[r] === 0) w += b.level === 'hard' ? 0.35 : 0.25;
      if (b.level === 'hard') {
        w *= b.scarcity[r];
        if (t === ctx.robber) w *= 0.6;
      }
      val += pipsOf(tile.number) * w;
      kinds.add(r);
    }
    val += kinds.size;
    const port = ctx.board.vertices[v].port;
    if (port === 'generic') val += 1;
    else if (port) val += b.prod[port] >= 5 || kinds.has(port) ? 2 : 0.5;
  }
  b.cache.set(key, val);
  return val;
}

function setupSettlement(b: Bot): Action | null {
  const cands = legalSettlementVertices(b.v, b.me);
  if (!cands.length) return null;
  let v: VertexId | undefined;
  if (b.level === 'easy') {
    // Pip-weighted random.
    const w = cands.map((c) => Math.pow(vertexPips(b.v, c), 2) + 0.5);
    let r = nextRandom(b.rng) * w.reduce((a, x) => a + x, 0);
    v = cands[cands.length - 1];
    for (let i = 0; i < cands.length; i++) {
      r -= w[i];
      if (r <= 0) {
        v = cands[i];
        break;
      }
    }
  } else {
    // Second settlement: also value what the first one lacks (spotValue does via prod).
    const ranked = [...cands].sort((x, y) => spotValue(b, y) - spotValue(b, x));
    const top = ranked.slice(0, b.level === 'hard' ? 1 : 2);
    v = pick(b.rng, top);
  }
  return v === undefined ? null : { type: 'placeSettlement', vertex: v };
}

function setupRoad(b: Bot): Action | null {
  const edges = legalRoadEdges(b.v, b.me);
  const from = b.v.setup?.lastSettlement;
  let e: EdgeId | undefined;
  if (b.level === 'easy' || from === null || from === undefined) e = pick(b.rng, edges);
  else e = setupRoadToward(b.rng, b.v, from, edges, (v) => spotValue(b, v));
  return e === undefined ? null : { type: 'placeRoad', edge: e };
}

/** Public points (+ my hidden ones) per player. */
function pointsOf(b: Bot, p: PlayerId): number {
  const pl = b.v.players.find((x) => x.id === p);
  if (!pl) return 0;
  return p === b.me ? b.v.hand!.victoryPoints : pl.publicVictoryPoints;
}

function leader(b: Bot): PlayerId | null {
  const opp = b.v.players.filter((p) => p.id !== b.me);
  if (!opp.length) return null;
  const max = Math.max(...opp.map((p) => p.publicVictoryPoints));
  const top = opp.filter((p) => p.publicVictoryPoints === max);
  return top.length === 1 ? top[0].id : null;
}

function chooseRobberTile(b: Bot): number | undefined {
  const tiles = legalRobberTiles(b.v, b.me);
  if (!tiles.length) return undefined;
  if (b.level === 'easy') {
    const notMine = tiles.filter((t) => !b.v.board.tiles[t].vertices.some((x) => b.v.buildings[x]?.owner === b.me));
    return pick(b.rng, notMine.length ? notMine : tiles);
  }
  if (b.level === 'medium') return pickRobberTile(b.rng, b.v, b.me, tiles);
  // hard: weight by how close each opponent is to winning, the leader most.
  const lead = leader(b);
  const maxVp = Math.max(1, ...b.v.players.map((p) => p.publicVictoryPoints));
  return pickRobberTile(b.rng, b.v, b.me, tiles, (o) => 0.5 + pointsOf(b, o) / maxVp + (o === lead ? 1 : 0));
}

function chooseVictim(b: Bot, cands: PlayerId[]): PlayerId | undefined {
  if (!cands.length) return undefined;
  if (b.level === 'easy') return pick(b.rng, cands);
  if (b.level === 'medium') return pickRichest(b.rng, b.v, cands);
  const cardsOf = (p: PlayerId) => b.v.players.find((x) => x.id === p)?.resourceCount ?? 0;
  return pickBest(b.rng, cands, (p) => cardsOf(p) + 0.5 * pointsOf(b, p));
}

// ── targets / building ──────────────────────────────────────────────────────

function myCitySpots(b: Bot): VertexId[] {
  if (myPlayer(b).citiesLeft <= 0) return [];
  const out: VertexId[] = [];
  for (const k in b.v.buildings) {
    const bd = b.v.buildings[k];
    if (bd.owner === b.me && bd.kind === 'settlement') out.push(Number(k));
  }
  return out;
}

function mySettlementSpots(b: Bot): VertexId[] {
  const k = 'settleSpots';
  if (b.cache.has(k)) return b.cache.get(k) as VertexId[];
  const out: VertexId[] = [];
  if (myPlayer(b).settlementsLeft > 0) {
    for (const vx of b.v.board.vertices) if (vertexOpen(b.v, vx.id) && ownRoadAt(b.v, b.me, vx.id)) out.push(vx.id);
  }
  b.cache.set(k, out);
  return out;
}

/** Hard: a road that takes (or keeps growing toward) Longest Road. */
function longestRoadEdge(b: Bot): EdgeId | null {
  const k = 'lrEdge';
  if (b.cache.has(k)) return b.cache.get(k) as EdgeId | null;
  let res: EdgeId | null = null;
  const meP = myPlayer(b);
  const holder = b.v.players.find((p) => p.hasLongestRoad);
  if (b.level === 'hard' && meP.roadsLeft > 0 && !meP.hasLongestRoad) {
    const mine = meP.longestRoadLength;
    const need = Math.max(5, holder ? holder.longestRoadLength + 1 : 5);
    if (mine >= 3 && need - mine <= 2) {
      let best = mine;
      for (const e of connectedRoadEdges(b.v, b.me)) {
        const len = longestRoadLength({ ...b.v, roads: { ...b.v.roads, [e]: b.me } }, b.me);
        if (len > best) {
          best = len;
          res = e;
        }
      }
    }
  }
  b.cache.set(k, res);
  return res;
}

/** A road worth building now: toward an open spot when none is reachable yet (hard: or for Longest Road). */
function usefulRoad(b: Bot): EdgeId | null {
  const k = 'useRoad';
  if (b.cache.has(k)) return b.cache.get(k) as EdgeId | null;
  let res: EdgeId | null = null;
  const meP = myPlayer(b);
  if (meP.roadsLeft > 0) {
    if (meP.settlementsLeft > 0 && mySettlementSpots(b).length === 0) {
      const plan = planRoad(b.v, b.me, (v) => spotValue(b, v), b.level === 'hard' ? 4 : 3, b.level === 'hard' ? 1.5 : 2);
      if (plan) res = plan.edge;
    }
    if (res === null) res = longestRoadEdge(b);
  }
  b.cache.set(k, res);
  return res;
}

function targetAvailable(b: Bot, t: Target): boolean {
  switch (t) {
    case 'city':
      return myCitySpots(b).length > 0;
    case 'settlement':
      return mySettlementSpots(b).length > 0;
    case 'devCard':
      return b.v.devDeckCount > 0;
    case 'road':
      return usefulRoad(b) !== null;
  }
}

function priorities(b: Bot): Target[] {
  if (b.level === 'hard') {
    // Longest Road within reach beats a dev card.
    return ['city', 'settlement', 'road', 'devCard'];
  }
  return ['city', 'settlement', 'devCard', 'road'];
}

function buildAction(b: Bot, t: Target): Action | null {
  switch (t) {
    case 'city': {
      const spots = myCitySpots(b);
      const v = b.level === 'easy' ? pick(b.rng, spots) : pickBest(b.rng, spots, (x) => spotValue(b, x));
      return v === undefined ? null : { type: 'placeCity', vertex: v };
    }
    case 'settlement': {
      const spots = mySettlementSpots(b);
      const v = b.level === 'easy' ? pick(b.rng, spots) : pickBest(b.rng, spots, (x) => spotValue(b, x));
      return v === undefined ? null : { type: 'placeSettlement', vertex: v };
    }
    case 'devCard':
      return { type: 'buyDevCard' };
    case 'road': {
      const e = usefulRoad(b);
      return e === null ? null : { type: 'placeRoad', edge: e };
    }
  }
}

function sub(a: ResourceCounts, c: ResourceCounts): ResourceCounts {
  const out = emptyCounts();
  for (const r of RESOURCES) out[r] = Math.max(0, a[r] - c[r]);
  return out;
}

function deficit(have: ResourceCounts, cost: ResourceCounts): ResourceCounts {
  const out = emptyCounts();
  for (const r of RESOURCES) out[r] = Math.max(0, cost[r] - have[r]);
  return out;
}

/** One build/buy/trade step during a build window; null when there's nothing worth doing. */
function buildStep(b: Bot, opts: { trades: boolean }): Action | null {
  const acc = buildAccess(b.v, b.me);
  const permitted = (t: Target) => (t === 'devCard' ? acc.devCard : acc[t] === 'paid');

  if (b.level === 'easy') {
    const opts2: Target[] = shuffle(b.rng, ['city', 'settlement', 'devCard', 'road'] as Target[]);
    for (const t of opts2) {
      if (!permitted(t) || !canAfford(b.avail, COSTS[t])) continue;
      if (t === 'road') {
        if (!chance(b, 0.6)) continue;
        const e = pick(b.rng, legalRoadEdges(b.v, b.me));
        if (e !== undefined) return { type: 'placeRoad', edge: e };
        continue;
      }
      if (!targetAvailable(b, t)) continue;
      const a = buildAction(b, t);
      if (a) return a;
    }
    // A handful of cards and nothing to build: one bank trade toward something.
    if (opts.trades && tradeWindow(b.v, b.me) && totalCards(b.avail) >= 5) {
      for (const t of opts2) {
        if (!permitted(t)) continue;
        if (t === 'road' ? !legalRoadEdges(b.v, b.me).length : !targetAvailable(b, t)) continue;
        const tr = bankTradeToward(b, b.avail, COSTS[t]);
        if (tr) return tr;
      }
    }
    return null;
  }

  // medium / hard: priority order; save for a close higher-priority build.
  let spendable = { ...b.avail };
  const canTrade = opts.trades && tradeWindow(b.v, b.me);
  for (const t of priorities(b)) {
    if (!permitted(t) || !targetAvailable(b, t)) continue;
    const cost = COSTS[t];
    if (canAfford(spendable, cost)) {
      const a = buildAction(b, t);
      if (a) return a;
      continue;
    }
    if (canTrade) {
      const tr = bankTradeToward(b, spendable, cost);
      if (tr) return tr;
      if (b.level === 'hard') {
        const ask = askPlayers(b, spendable, cost);
        if (ask) return ask;
      }
    }
    const miss = totalCards(deficit(spendable, cost));
    const saveWithin = b.level === 'hard' ? 3 : 2;
    if ((t === 'city' || t === 'settlement') && miss <= saveWithin) {
      // Keep what we have toward it; lower priorities only use the rest.
      spendable = sub(spendable, cost);
    }
  }
  return null;
}

/** First bank/harbour trade of a plan that makes `cost` affordable right now (null if none). */
function bankTradeToward(b: Bot, have: ResourceCounts, cost: ResourceCounts): Action | null {
  const ratios = tradeRatios(b.v, b.me);
  const need = deficit(have, cost);
  if (totalCards(need) === 0) return null;
  const surplus = sub(have, cost);
  const bank = { ...b.bank };
  let first: Action | null = null;
  for (const r of RESOURCES) {
    for (let i = 0; i < need[r]; i++) {
      if (bank[r] < 1) return null;
      // Cheapest ratio first, then the biggest surplus.
      let give: Resource | null = null;
      for (const g of RESOURCES) {
        if (g === r || surplus[g] < ratios[g]) continue;
        if (!give || ratios[g] < ratios[give] || (ratios[g] === ratios[give] && surplus[g] > surplus[give])) give = g;
      }
      if (!give) return null;
      surplus[give] -= ratios[give];
      bank[r]--;
      first ??= { type: 'bankTrade', give: counts({ [give]: ratios[give] }), get: counts({ [r]: 1 }) };
    }
  }
  return first;
}

/** The most useful thing to aim for right now, ignoring affordability (for trades and discards). */
function mainTarget(b: Bot): Target | null {
  for (const t of priorities(b)) if (targetAvailable(b, t)) return t;
  return null;
}

function chooseDiscard(b: Bot, n: number): ResourceCounts {
  if (b.level === 'easy') {
    const cards: Resource[] = [];
    for (const r of RESOURCES) for (let i = 0; i < b.hand[r]; i++) cards.push(r);
    shuffle(b.rng, cards);
    const out = emptyCounts();
    for (const r of cards.slice(0, n)) out[r]++;
    return out;
  }
  if (b.level === 'medium') return greedyDiscard(b.hand, n);
  const t = mainTarget(b);
  return greedyDiscard(b.hand, n, t ? COSTS[t] : undefined);
}

// ── development cards ────────────────────────────────────────────────────────

function devStep(b: Bot, preRoll: boolean): Action | null {
  const v = b.v;
  if (!devPlayWindow(v, b.me)) return null;
  const can = (c: DevCard) => canPlayDevCard(v, b.me, c);
  if (b.level === 'easy') {
    if (!chance(b, 0.15)) return null;
    const cards = (['knight', 'roadBuilding', 'yearOfPlenty', 'monopoly'] as const).filter(can);
    const c = pick(b.rng, cards);
    if (!c) return null;
    if (c === 'knight') return { type: 'playKnight' };
    if (c === 'roadBuilding') return preRoll ? null : { type: 'playRoadBuilding' };
    if (c === 'monopoly') return { type: 'playMonopoly', resource: pick(b.rng, RESOURCES)! };
    const avail = RESOURCES.filter((r) => b.bank[r] >= 2);
    const r = pick(b.rng, avail);
    return r ? { type: 'playYearOfPlenty', resources: [r, r] } : null;
  }
  const meP = myPlayer(b);
  if (can('knight')) {
    const tile = v.board.tiles[v.robber];
    const robberOnMe = tile.number !== null && tile.vertices.some((x) => v.buildings[x]?.owner === b.me);
    const others = Math.max(0, ...v.players.filter((p) => p.id !== b.me).map((p) => p.playedKnights));
    const armyGain = !meP.hasLargestArmy && meP.playedKnights + 1 >= 3 && meP.playedKnights + 1 > others;
    if (robberOnMe || armyGain) return { type: 'playKnight' };
  }
  if (preRoll) return null;
  if (can('roadBuilding') && usefulRoad(b) !== null) return { type: 'playRoadBuilding' };
  if (can('yearOfPlenty')) {
    const pickYop = chooseYearOfPlenty(b);
    if (pickYop) return { type: 'playYearOfPlenty', resources: pickYop };
  }
  if (can('monopoly')) {
    const r = chooseMonopoly(b);
    if (r) return { type: 'playMonopoly', resource: r };
  }
  return null;
}

function chooseYearOfPlenty(b: Bot): [Resource, Resource] | null {
  const bankHas = (a: Resource, c: Resource) => (a === c ? b.bank[a] >= 2 : b.bank[a] >= 1 && b.bank[c] >= 1);
  for (const t of priorities(b)) {
    if (!targetAvailable(b, t)) continue;
    const need = deficit(b.avail, COSTS[t]);
    const n = totalCards(need);
    if (n === 0 || n > 2) {
      if (b.level === 'hard' && n > 2 && (t === 'city' || t === 'settlement')) {
        // Hard: take the two scarcest missing cards anyway (the card does nothing in hand).
        const miss = RESOURCES.filter((r) => need[r] > 0).sort((x, y) => need[y] - need[x] || b.scarcity[y] - b.scarcity[x]);
        const a = miss[0];
        const c = need[a] >= 2 ? a : (miss[1] ?? a);
        if (bankHas(a, c)) return [a, c];
      }
      continue;
    }
    const list: Resource[] = [];
    for (const r of RESOURCES) for (let i = 0; i < need[r]; i++) list.push(r);
    if (list.length === 1) {
      // A second card for the next build: the scarcest resource we produce least.
      const extra = [...RESOURCES].sort((x, y) => b.prod[x] / b.scarcity[x] - b.prod[y] / b.scarcity[y]);
      list.push(extra.find((r) => (r === list[0] ? b.bank[r] >= 2 : b.bank[r] >= 1)) ?? list[0]);
    }
    if (bankHas(list[0], list[1])) return [list[0], list[1]];
  }
  return null;
}

function chooseMonopoly(b: Bot): Resource | null {
  const opp = b.v.players.filter((p) => p.id !== b.me);
  const oppCards = opp.reduce((a, p) => a + p.resourceCount, 0);
  const t = mainTarget(b);
  const need = t ? deficit(b.avail, COSTS[t]) : emptyCounts();
  if (b.level === 'medium') {
    if (oppCards < 2 * opp.length + 2) return null;
    const r = [...RESOURCES].sort((x, y) => need[y] - need[x] || b.prod[x] - b.prod[y])[0];
    return need[r] > 0 ? r : null;
  }
  // hard: count cards from the public log.
  const est = estimateHands(b.v);
  let best: Resource | null = null;
  let bestVal = 0;
  for (const r of RESOURCES) {
    let haul = 0;
    for (const p of opp) haul += est[p.id]?.[r] ?? 0;
    const val = haul * (need[r] > 0 ? 1.5 : 1);
    if (val > bestVal) {
      bestVal = val;
      best = r;
    }
  }
  return best && bestVal >= 3 ? best : null;
}

// ── player trades ────────────────────────────────────────────────────────────

/** Events since the start of this turn (classic) or this roll (rush), newest first. */
function* recentEvents(v: GameView): Generator<GameEvent> {
  const marker = v.settings.mode === 'rush' ? 'diceRolled' : 'turnStarted';
  for (let i = v.log.length - 1; i >= 0; i--) {
    const e = v.log[i].event;
    if (e.type === marker) return;
    yield e;
  }
}

function offeredRecently(b: Bot): number {
  let n = 0;
  for (const e of recentEvents(b.v)) if (e.type === 'tradeOffered' && e.offer.from === b.me) n++;
  return n;
}

/** Hard: ask everyone for a 1:1 swap of a surplus card for the one card we miss. */
function askPlayers(b: Bot, have: ResourceCounts, cost: ResourceCounts): Action | null {
  const need = deficit(have, cost);
  if (totalCards(need) !== 1) return null;
  if (offeredRecently(b) >= 1) return null;
  if (b.v.trades.filter((t) => t.from === b.me).length >= MAX_OPEN_OFFERS) return null;
  const want = RESOURCES.find((r) => need[r] > 0)!;
  const surplus = sub(have, cost);
  const give = pickBest(b.rng, RESOURCES.filter((r) => surplus[r] > 0 && r !== want), (r) => surplus[r] - b.scarcity[r]);
  if (!give) return null;
  const others = b.v.players.filter((p) => p.id !== b.me);
  const near = b.v.settings.victoryPoints - 2;
  const to = others.filter((p) => p.publicVictoryPoints < near).map((p) => p.id);
  if (!to.length) return null;
  return {
    type: 'offerTrade',
    give: counts({ [give]: 1 }),
    get: counts({ [want]: 1 }),
    ...(to.length === others.length ? {} : { to }),
  };
}

/** Did the acceptor `w` possibly lose cards since accepting `offer`? (Then don't confirm: it may fail.) */
function acceptorValid(b: Bot, offer: TradeOffer, w: PlayerId): boolean {
  const p = b.v.players.find((x) => x.id === w);
  if (!p || p.resourceCount < totalCards(offer.get)) return false;
  for (let i = b.v.log.length - 1; i >= 0; i--) {
    const e = b.v.log[i].event;
    if (e.type === 'tradeResponded' && e.offerId === offer.id && e.player === w) return e.response === 'accepted';
    switch (e.type) {
      case 'stolen':
        if (e.victim === w) return false;
        break;
      case 'discarded':
      case 'bankTraded':
      case 'devCardBought':
        if (e.player === w) return false;
        break;
      case 'built':
        if (e.player === w && !e.free) return false;
        break;
      case 'monopoly':
        if ((e.taken[w] ?? 0) > 0) return false;
        break;
      case 'tradeCompleted':
        if (e.from === w || e.to === w) return false;
        break;
    }
  }
  return false;
}

/** Handle our own open offers: confirm with the first valid acceptor, wait, or cancel. */
function ownOffers(b: Bot): Action | 'wait' | null {
  const mine = b.v.trades.filter((t) => t.from === b.me);
  if (!mine.length) return null;
  if (!respondWindow(b.v, b.me)) return null;
  for (const o of mine) {
    if (!canAfford(b.hand, o.give)) return { type: 'cancelTrade', offerId: o.id };
    const w = o.to.find((x) => o.responses[x] === 'accepted' && acceptorValid(b, o, x));
    if (w) return { type: 'confirmTrade', offerId: o.id, withPlayer: w };
    if (o.to.some((x) => o.responses[x] === 'pending')) return 'wait';
    return { type: 'cancelTrade', offerId: o.id };
  }
  return null;
}

/** Answer offers addressed to us that we haven't answered yet. */
function answerOffers(b: Bot): Action | null {
  if (!respondWindow(b.v, b.me)) return null;
  for (const o of b.v.trades) {
    if (!o.to.includes(b.me) || o.responses[b.me] !== 'pending') continue;
    return { type: 'respondTrade', offerId: o.id, response: wantsOffer(b, o) ? 'accept' : 'decline' };
  }
  return null;
}

function wantsOffer(b: Bot, o: TradeOffer): boolean {
  if (b.level === 'easy') return false;
  if (!canAfford(b.avail, o.get)) return false;
  if (o.counterTo !== null && b.v.settings.mode === 'classic') {
    // Accepting a counter completes it at once: the proposer must still hold the cards.
    const p = b.v.players.find((x) => x.id === o.from);
    if (!p || p.resourceCount < totalCards(o.give)) return false;
  }
  if (totalCards(o.give) < totalCards(o.get)) return false;
  if (b.level === 'hard' && pointsOf(b, o.from) >= b.v.settings.victoryPoints - 2) return false;
  const t = mainTarget(b);
  if (!t) return false;
  const cost = COSTS[t];
  const need = deficit(b.avail, cost);
  const surplus = sub(b.avail, cost);
  const helps = RESOURCES.some((r) => o.give[r] > 0 && need[r] > 0);
  const spare = RESOURCES.every((r) => o.get[r] <= surplus[r]);
  return helps && spare;
}

// ── misc ─────────────────────────────────────────────────────────────────────

function freeRoad(b: Bot): Action | null {
  const edges = legalRoadEdges(b.v, b.me);
  if (!edges.length) return null;
  let e: EdgeId | undefined;
  if (b.level !== 'easy') {
    const plan = planRoad(b.v, b.me, (v) => spotValue(b, v), 4, 1.5);
    if (plan && edges.includes(plan.edge)) e = plan.edge;
    else {
      const lr = longestRoadEdge(b);
      if (lr !== null && edges.includes(lr)) e = lr;
    }
  }
  e ??= pick(b.rng, edges);
  return e === undefined ? null : { type: 'placeRoad', edge: e };
}

/** Hard, big island: ask for a special build when we could build something right now. */
function requestSpecial(b: Bot): Action | null {
  if (b.level !== 'hard' || !canRequestSpecialBuild(b.v, b.me)) return null;
  const affordable = (['city', 'settlement', 'road', 'devCard'] as Target[]).some(
    (t) => targetAvailable(b, t) && canAfford(b.avail, COSTS[t]),
  );
  return affordable ? { type: 'requestSpecialBuild' } : null;
}

// ── card counting from the public log ────────────────────────────────────────

function costOfPiece(piece: 'road' | 'settlement' | 'city'): ResourceCounts {
  return COSTS[piece];
}

/** Bank contents rebuilt from the public log (used when bank cards are hidden). */
export function bankFromLog(v: GameView): ResourceCounts {
  const size = BANK_SIZE[v.settings.map];
  const bank = counts({ brick: size, lumber: size, wool: size, grain: size, ore: size });
  const add = (c: Partial<ResourceCounts>, sign: number) => {
    for (const r of RESOURCES) bank[r] += sign * (c[r] ?? 0);
  };
  for (const { event: e } of v.log) {
    switch (e.type) {
      case 'setupResources':
        for (const p of e.payouts) bank[p.resource] -= p.count;
        break;
      case 'resourcesProduced':
        for (const p of e.payouts) bank[p.resource] -= p.count;
        break;
      case 'discarded':
        if (e.resources) add(e.resources, 1);
        break;
      case 'built':
        if (!e.free) add(costOfPiece(e.piece), 1);
        break;
      case 'devCardBought':
        add(COSTS.devCard, 1);
        break;
      case 'yearOfPlenty':
        for (const r of e.resources) bank[r]--;
        break;
      case 'bankTraded':
        add(e.give, 1);
        add(e.get, -1);
        break;
    }
  }
  for (const r of RESOURCES) bank[r] = Math.max(0, bank[r]);
  return bank;
}

/** Rough per-player hands from the public log (unknown steals come off the biggest pile). */
export function estimateHands(v: GameView): Record<PlayerId, ResourceCounts> {
  const est: Record<PlayerId, ResourceCounts> = {};
  for (const p of v.players) est[p.id] = emptyCounts();
  const add = (p: PlayerId, c: Partial<ResourceCounts>, sign: number) => {
    const h = est[p];
    if (!h) return;
    for (const r of RESOURCES) h[r] = Math.max(0, h[r] + sign * (c[r] ?? 0));
  };
  for (const { event: e } of v.log) {
    switch (e.type) {
      case 'setupResources':
        for (const p of e.payouts) add(e.player, { [p.resource]: p.count }, 1);
        break;
      case 'resourcesProduced':
        for (const p of e.payouts) add(p.player, { [p.resource]: p.count }, 1);
        break;
      case 'discarded':
        if (e.resources) add(e.player, e.resources, -1);
        break;
      case 'built':
        if (!e.free) add(e.player, costOfPiece(e.piece), -1);
        break;
      case 'devCardBought':
        add(e.player, COSTS.devCard, -1);
        break;
      case 'yearOfPlenty':
        for (const r of e.resources) add(e.player, { [r]: 1 }, 1);
        break;
      case 'bankTraded':
        add(e.player, e.give, -1);
        add(e.player, e.get, 1);
        break;
      case 'tradeCompleted':
        add(e.from, e.give, -1);
        add(e.from, e.get, 1);
        add(e.to, e.give, 1);
        add(e.to, e.get, -1);
        break;
      case 'monopoly':
        for (const [p, n] of Object.entries(e.taken)) add(p, { [e.resource]: n }, -1);
        add(e.player, { [e.resource]: e.total }, 1);
        break;
      case 'stolen': {
        if (e.resource) {
          add(e.victim, { [e.resource]: 1 }, -1);
          add(e.thief, { [e.resource]: 1 }, 1);
        } else {
          const h = est[e.victim];
          if (h) {
            const r = [...RESOURCES].sort((x, y) => h[y] - h[x])[0];
            if (h[r] > 0) h[r]--;
          }
        }
        break;
      }
    }
  }
  // Scale down to the public card counts (never more than they hold).
  for (const p of v.players) {
    const h = est[p.id];
    const n = totalCards(h);
    if (n > p.resourceCount && n > 0) {
      const f = p.resourceCount / n;
      for (const r of RESOURCES) h[r] = Math.floor(h[r] * f);
    }
  }
  return est;
}
