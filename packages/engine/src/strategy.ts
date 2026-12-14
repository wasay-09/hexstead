// Board-evaluation helpers shared by the timeout defaults (autoAction) and the
// bots. Everything works on a RulesCtx, so it runs on a GameState as well as on
// a redacted per-player GameView.
import { RESOURCES, type EdgeId, type PlayerId, type Resource, type ResourceCounts, type TileId, type VertexId } from './types';
import { emptyCounts } from './counts';
import { randInt, type Rng } from './rng';
import { tileResource } from './board';
import { cardCountOf, robberCandidates, vertexOpen, type RulesCtx } from './rules';

/** Dots on a number token: 2/12 → 1 … 6/8 → 5; no number (desert) → 0. */
export function pipsOf(n: number | null | undefined): number {
  return n === null || n === undefined || n === 7 ? 0 : 6 - Math.abs(7 - n);
}

/** Sum of pips of the numbered tiles around a vertex. */
export function vertexPips(ctx: RulesCtx, v: VertexId): number {
  let s = 0;
  for (const t of ctx.board.vertices[v].tiles) s += pipsOf(ctx.board.tiles[t].number);
  return s;
}

/** Distinct resources produced around a vertex. */
export function vertexResources(ctx: RulesCtx, v: VertexId): Resource[] {
  const out = new Set<Resource>();
  for (const t of ctx.board.vertices[v].tiles) {
    const tile = ctx.board.tiles[t];
    const r = tileResource(tile.kind);
    if (r && tile.number !== null) out.add(r);
  }
  return [...out];
}

export function pick<T>(rng: Rng, arr: readonly T[]): T | undefined {
  return arr.length ? arr[randInt(rng, arr.length)] : undefined;
}

/** Highest-scoring items (ties kept), then one of them at random. */
export function pickBest<T>(rng: Rng, items: readonly T[], score: (x: T) => number, eps = 1e-9): T | undefined {
  let best = -Infinity;
  let top: T[] = [];
  for (const x of items) {
    const s = score(x);
    if (s > best + eps) {
      best = s;
      top = [x];
    } else if (Math.abs(s - best) <= eps) top.push(x);
  }
  return pick(rng, top);
}

/** Candidate vertices ordered by pip sum, ties broken by resource diversity (stable otherwise). */
export function rankByPips(ctx: RulesCtx, verts: readonly VertexId[]): { v: VertexId; pips: number; diversity: number }[] {
  return verts
    .map((v) => ({ v, pips: vertexPips(ctx, v), diversity: vertexResources(ctx, v).length }))
    .sort((a, b) => b.pips - a.pips || b.diversity - a.diversity || a.v - b.v);
}

/** Random pick among the top `k` vertices by pip sum (ties broken by diversity). */
export function pickTopSpot(rng: Rng, ctx: RulesCtx, verts: readonly VertexId[], k = 3): VertexId | undefined {
  const top = rankByPips(ctx, verts).slice(0, k);
  return pick(rng, top)?.v;
}

/**
 * Setup road: among `edges` (all touching `from`), the one heading toward the best
 * open settlement spot two edges away (three edges away counts at 70 %).
 */
export function setupRoadToward(
  rng: Rng,
  ctx: RulesCtx,
  from: VertexId,
  edges: readonly EdgeId[],
  spotScore: (v: VertexId) => number,
): EdgeId | undefined {
  const value = (e: EdgeId) => {
    const [a, b] = ctx.board.edges[e].vertices;
    const n = a === from ? b : a;
    let best = 0;
    for (const w of ctx.board.vertices[n].neighbors) {
      if (w === from) continue;
      if (vertexOpen(ctx, w)) best = Math.max(best, spotScore(w));
      if (ctx.buildings[w]) continue; // can't build through an opponent's building
      for (const x of ctx.board.vertices[w].neighbors) {
        if (x === n || x === from) continue;
        if (vertexOpen(ctx, x)) best = Math.max(best, 0.7 * spotScore(x));
      }
    }
    return best;
  };
  return pickBest(rng, edges, value);
}

export interface RobberScore {
  tile: TileId;
  /** Damage to opponents (pips × building weight, optionally weighted per owner). */
  score: number;
  /** The tile touches one of the mover's own buildings. */
  hitsSelf: boolean;
}

/** How much putting the robber on each tile hurts the mover's opponents. */
export function robberScores(
  ctx: RulesCtx,
  mover: PlayerId,
  tiles: readonly TileId[],
  ownerWeight: (owner: PlayerId) => number = () => 1,
): RobberScore[] {
  return tiles.map((tile) => {
    const t = ctx.board.tiles[tile];
    const pips = pipsOf(t.number);
    let score = 0;
    let hitsSelf = false;
    for (const v of t.vertices) {
      const b = ctx.buildings[v];
      if (!b) continue;
      if (b.owner === mover) hitsSelf = true;
      else score += pips * (b.kind === 'city' ? 2 : 1) * ownerWeight(b.owner);
    }
    // Being able to steal is worth a little too.
    if (robberCandidates(ctx, mover, tile).length) score += 0.5;
    return { tile, score, hitsSelf };
  });
}

/** Best robber tile: never one touching your own buildings when avoidable, then the most damage. */
export function pickRobberTile(
  rng: Rng,
  ctx: RulesCtx,
  mover: PlayerId,
  tiles: readonly TileId[],
  ownerWeight?: (owner: PlayerId) => number,
): TileId | undefined {
  const scores = robberScores(ctx, mover, tiles, ownerWeight);
  const clean = scores.filter((s) => !s.hitsSelf);
  return pickBest(rng, clean.length ? clean : scores, (s) => s.score)?.tile;
}

/** Steal victim holding the most cards (ties random). */
export function pickRichest(rng: Rng, ctx: RulesCtx, cands: readonly PlayerId[]): PlayerId | undefined {
  return pickBest(rng, cands, (p) => cardCountOf(ctx, p));
}

/** Discard `n` cards, always from the currently largest pile (keeps a balanced hand). */
export function greedyDiscard(hand: ResourceCounts, n: number, keep?: ResourceCounts): ResourceCounts {
  const left = { ...hand };
  const out = emptyCounts();
  for (let i = 0; i < n; i++) {
    let best: Resource | null = null;
    // First pass: piles above what we want to keep; second: anything.
    for (const pass of [0, 1]) {
      for (const r of RESOURCES) {
        const spare = pass === 0 && keep ? left[r] - keep[r] : left[r];
        if (spare <= 0) continue;
        const cur = best === null ? -1 : pass === 0 && keep ? left[best] - keep[best] : left[best];
        if (spare > cur) best = r;
      }
      if (best) break;
    }
    if (!best) break;
    left[best]--;
    out[best]++;
  }
  return out;
}

/**
 * Shortest-path road planner. From the player's network (own buildings, and own
 * road ends not blocked by an opponent building), BFS over empty edges up to
 * `maxDist` edges; every reached open vertex is a target worth
 * `spotValue(v) - distCost × dist`. Returns the first edge of the path to the
 * best target (always a legal road under the normal rule).
 */
export function planRoad(
  ctx: RulesCtx,
  pid: PlayerId,
  spotValue: (v: VertexId) => number,
  maxDist = 3,
  distCost = 1.5,
): { edge: EdgeId; target: VertexId; dist: number; value: number } | null {
  const { board, buildings, roads } = ctx;
  const dist = new Map<VertexId, number>();
  const first = new Map<VertexId, EdgeId>();
  const queue: VertexId[] = [];
  const oppAt = (v: VertexId) => !!buildings[v] && buildings[v].owner !== pid;
  for (const v of board.vertices) {
    const mineB = buildings[v.id]?.owner === pid;
    const myRoad = v.edges.some((e) => roads[e] === pid);
    if (mineB || (myRoad && !oppAt(v.id))) {
      dist.set(v.id, 0);
      queue.push(v.id);
    }
  }
  let best: { edge: EdgeId; target: VertexId; dist: number; value: number } | null = null;
  for (let qi = 0; qi < queue.length; qi++) {
    const v = queue[qi];
    const d = dist.get(v)!;
    if (d > 0) {
      if (vertexOpen(ctx, v)) {
        const value = spotValue(v) - distCost * d;
        if (!best || value > best.value) best = { edge: first.get(v)!, target: v, dist: d, value };
      }
      if (oppAt(v)) continue;
    }
    if (d >= maxDist) continue;
    for (const e of board.vertices[v].edges) {
      if (roads[e] !== undefined) continue;
      const [a, b] = board.edges[e].vertices;
      const w = a === v ? b : a;
      if (dist.has(w)) continue;
      dist.set(w, d + 1);
      first.set(w, d === 0 ? e : first.get(v)!);
      queue.push(w);
    }
  }
  return best;
}
