// Who the game waits on, every legal action (sampled for discards/trades), and
// the timeout default action.
import { RESOURCES, type Action, type GameState, type PlayerId, type Resource, type ResourceCounts } from './types';
import { deriveRng, shuffle, type Rng } from './rng';
import { COSTS, canAfford, counts, emptyCounts } from './counts';
import {
  buildAccess,
  canMoveRobber,
  canPlayDevCard,
  canRequestSpecialBuild,
  canVoteRoll,
  currentId,
  legalCityVertices,
  legalRoadEdges,
  legalRobberTiles,
  legalSettlementVertices,
  respondWindow,
  robberCandidates,
  tradeRatios,
  tradeWindow,
} from './rules';
import { MAX_OPEN_OFFERS } from './engine';
import { greedyDiscard, pick, pickRichest, pickRobberTile, pickTopSpot, planRoad, setupRoadToward, vertexPips, vertexResources } from './strategy';

/** Players the game is waiting on (for timers). Rush with nothing pending → []. */
export function pendingActors(state: GameState): PlayerId[] {
  const s = state;
  const bySeat = (ids: PlayerId[]) => s.players.filter((p) => ids.includes(p.id)).map((p) => p.id);
  switch (s.phase) {
    case 'gameOver':
      return [];
    case 'discard':
      return bySeat(Object.keys(s.pendingDiscards));
    case 'specialBuild':
      return s.specialBuilder ? [s.specialBuilder] : [];
    case 'rush': {
      const owing = Object.keys(s.pendingDiscards);
      if (owing.length) return bySeat(owing);
      return s.rush?.robber ? [s.rush.robber.player] : [];
    }
    default:
      return [s.players[s.currentPlayer].id];
  }
}

/** Deterministic local RNG derived from the state (never advances state.rng). */
function localRng(state: GameState, salt: string): Rng {
  return deriveRng(state.rng, `${salt}#${state.actionCounter}`);
}

function randomDiscard(rng: Rng, hand: ResourceCounts, n: number): ResourceCounts {
  const cards: Resource[] = [];
  for (const r of RESOURCES) for (let i = 0; i < hand[r]; i++) cards.push(r);
  shuffle(rng, cards);
  const out = emptyCounts();
  for (const r of cards.slice(0, n)) out[r]++;
  return out;
}

const key = (c: ResourceCounts) => RESOURCES.map((r) => c[r]).join(',');

/**
 * Every legal action for `player`. Placements, robber, dev cards, bank 1-unit
 * trades are exhaustive; discards and player-trade offers are a sample set.
 */
export function legalActions(state: GameState, player: PlayerId): Action[] {
  const s = state;
  const p = s.players.find((x) => x.id === player);
  if (!p || s.phase === 'gameOver') return [];
  const out: Action[] = [];
  const rng = localRng(s, `legal:${player}`);

  // Discards come first: while owed (classic discard phase / rush lock) nothing else is possible for them.
  const owed = s.pendingDiscards[player];
  if (owed !== undefined) {
    const seen = new Set<string>();
    const opts = [greedyDiscard(p.resources, owed)];
    for (let i = 0; i < 3; i++) opts.push(randomDiscard(rng, p.resources, owed));
    for (const d of opts) {
      if (seen.has(key(d))) continue;
      seen.add(key(d));
      out.push({ type: 'discard', resources: d });
    }
  }

  const acc = buildAccess(s, player);
  if (acc.settlement && (acc.settlement !== 'paid' || canAfford(p.resources, COSTS.settlement))) {
    for (const v of legalSettlementVertices(s, player)) out.push({ type: 'placeSettlement', vertex: v });
  }
  if (acc.road && (acc.road !== 'paid' || canAfford(p.resources, COSTS.road))) {
    for (const e of legalRoadEdges(s, player)) out.push({ type: 'placeRoad', edge: e });
  }
  if (acc.city && canAfford(p.resources, COSTS.city)) {
    for (const v of legalCityVertices(s, player)) out.push({ type: 'placeCity', vertex: v });
  }
  if (acc.devCard && s.devDeck.length > 0 && canAfford(p.resources, COSTS.devCard)) out.push({ type: 'buyDevCard' });

  if (s.settings.mode === 'classic' && s.phase === 'preRoll' && currentId(s) === player) out.push({ type: 'rollDice' });

  if (canMoveRobber(s, player)) for (const t of legalRobberTiles(s, player)) out.push({ type: 'moveRobber', tile: t });
  if (s.phase === 'steal' && currentId(s) === player) {
    for (const v of robberCandidates(s, player, s.robber)) out.push({ type: 'steal', victim: v });
  }
  if (s.phase === 'rush' && s.rush?.robber?.player === player && s.rush.robber.step === 'steal' && owed === undefined) {
    for (const v of s.rush.robber.candidates) out.push({ type: 'steal', victim: v });
  }

  // Development cards.
  if (canPlayDevCard(s, player, 'knight')) out.push({ type: 'playKnight' });
  if (canPlayDevCard(s, player, 'roadBuilding')) out.push({ type: 'playRoadBuilding' });
  if (canPlayDevCard(s, player, 'yearOfPlenty')) {
    for (let i = 0; i < RESOURCES.length; i++) {
      for (let j = i; j < RESOURCES.length; j++) {
        const a = RESOURCES[i];
        const b = RESOURCES[j];
        if (a === b ? s.bank[a] >= 2 : s.bank[a] >= 1 && s.bank[b] >= 1) out.push({ type: 'playYearOfPlenty', resources: [a, b] });
      }
    }
  }
  if (canPlayDevCard(s, player, 'monopoly')) for (const r of RESOURCES) out.push({ type: 'playMonopoly', resource: r });

  // Trading.
  if (tradeWindow(s, player)) {
    const ratios = tradeRatios(s, player);
    for (const give of RESOURCES) {
      if (p.resources[give] < ratios[give]) continue;
      for (const get of RESOURCES) {
        if (get === give || s.bank[get] < 1) continue;
        out.push({ type: 'bankTrade', give: counts({ [give]: ratios[give] }), get: counts({ [get]: 1 }) });
      }
    }
    if (s.trades.filter((t) => t.from === player).length < MAX_OPEN_OFFERS) {
      for (const give of RESOURCES) {
        if (p.resources[give] < 1) continue;
        for (const get of RESOURCES) {
          if (get === give) continue;
          out.push({ type: 'offerTrade', give: counts({ [give]: 1 }), get: counts({ [get]: 1 }) });
        }
      }
    }
  }
  if (respondWindow(s, player)) {
    const myOpen = s.trades.filter((t) => t.from === player).length;
    for (const t of s.trades) {
      if (t.to.includes(player) && !(s.settings.mode === 'rush' && t.responses[player] === 'declined')) {
        const r = t.responses[player];
        const canPayGet = canAfford(p.resources, t.get);
        const fromP = s.players.find((x) => x.id === t.from)!;
        const isCounter = t.counterTo !== null && s.settings.mode === 'classic';
        if (r !== 'accepted' && canPayGet && (!isCounter || canAfford(fromP.resources, t.give))) {
          out.push({ type: 'respondTrade', offerId: t.id, response: 'accept' });
        }
        if (r !== 'declined') out.push({ type: 'respondTrade', offerId: t.id, response: 'decline' });
        // Counter-offer (classic only, to the current player's own offers).
        if (s.settings.mode === 'classic' && t.counterTo === null && t.from === currentId(s) && myOpen < MAX_OPEN_OFFERS) {
          for (const r2 of RESOURCES) {
            if (p.resources[r2] < 1 || t.give[r2] > 0) continue;
            out.push({ type: 'offerTrade', give: counts({ [r2]: 1 }), get: { ...t.give }, counterTo: t.id });
            break;
          }
        }
      }
      if (t.from === player) {
        out.push({ type: 'cancelTrade', offerId: t.id });
        if (canAfford(p.resources, t.give)) {
          for (const w of t.to) {
            const wp = s.players.find((x) => x.id === w)!;
            if (t.responses[w] === 'accepted' && canAfford(wp.resources, t.get)) {
              out.push({ type: 'confirmTrade', offerId: t.id, withPlayer: w });
            }
          }
        }
      }
    }
  }

  if (
    (s.phase === 'main' && currentId(s) === player) ||
    (s.phase === 'specialBuild' && s.specialBuilder === player)
  ) {
    out.push({ type: 'endTurn' });
  }
  if (canRequestSpecialBuild(s, player)) out.push({ type: 'requestSpecialBuild' });
  if (canVoteRoll(s, player)) out.push({ type: 'voteRoll' });
  return out;
}

/**
 * What to do for `player` when their timer runs out (null if nothing is required
 * of them). Deterministic for a given state. Conservative: it never spends cards.
 * - setup settlement: random among the top 3 legal spots by pip sum (ties → diversity);
 *   setup road: toward the best open spot reachable from that settlement;
 * - robber: the tile hurting opponents most (pips × their buildings), never your own if avoidable;
 * - steal: the victim with the most cards; discard: from the largest piles;
 * - otherwise roll / end the turn; Road Building roads head for the best open spot.
 */
export function autoAction(state: GameState, player: PlayerId): Action | null {
  const s = state;
  if (!pendingActors(s).includes(player)) return null;
  const p = s.players.find((x) => x.id === player)!;
  const rng = localRng(s, `auto:${player}`);
  const owed = s.pendingDiscards[player];
  if (owed !== undefined) return { type: 'discard', resources: greedyDiscard(p.resources, owed) };
  const spot = (v: number) => vertexPips(s, v) + 0.1 * vertexResources(s, v).length;
  const robberTile = () => {
    const t = pickRobberTile(rng, s, player, legalRobberTiles(s, player));
    return t === undefined ? null : ({ type: 'moveRobber', tile: t } as const);
  };
  switch (s.phase) {
    case 'setup': {
      if (s.setup?.step === 'settlement') {
        const v = pickTopSpot(rng, s, legalSettlementVertices(s, player));
        return v === undefined ? null : { type: 'placeSettlement', vertex: v };
      }
      const from = s.setup?.lastSettlement;
      const edges = legalRoadEdges(s, player);
      const e = from === null || from === undefined ? pick(rng, edges) : setupRoadToward(rng, s, from, edges, spot);
      return e === undefined ? null : { type: 'placeRoad', edge: e };
    }
    case 'preRoll':
      return { type: 'rollDice' };
    case 'main':
    case 'specialBuild':
      return { type: 'endTurn' };
    case 'roadBuilding': {
      const edges = legalRoadEdges(s, player);
      const plan = planRoad(s, player, spot);
      const e = plan && edges.includes(plan.edge) ? plan.edge : pick(rng, edges);
      return e === undefined ? null : { type: 'placeRoad', edge: e };
    }
    case 'moveRobber':
      return robberTile();
    case 'steal': {
      const v = pickRichest(rng, s, robberCandidates(s, player, s.robber));
      return v === undefined ? null : { type: 'steal', victim: v };
    }
    case 'rush': {
      const r = s.rush?.robber;
      if (!r || r.player !== player) return null;
      if (r.step === 'move') return robberTile();
      const v = pickRichest(rng, s, r.candidates);
      return v === undefined ? null : { type: 'steal', victim: v };
    }
    default:
      return null;
  }
}
