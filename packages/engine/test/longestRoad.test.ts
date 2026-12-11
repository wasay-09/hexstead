import { describe, expect, it } from 'vitest';
import { longestRoadLength, victoryPoints, COSTS, type GameState, type PlayerId } from '../src/index';
import { act, blankGame, eventsOf, give, P, pathEdges, putRoad, putSettlement, rejects, simplePath } from './helpers';

function asTurn(s: GameState, pid: PlayerId): GameState {
  const t = structuredClone(s);
  t.currentPlayer = P(t, pid).seat;
  t.phase = 'main';
  return t;
}

/** Interior tile: all 6 vertices have 3 neighbours. */
function interiorTile(s: GameState, skip = 0) {
  return s.board.tiles.filter((t) => t.vertices.every((v) => s.board.vertices[v].neighbors.length === 3))[skip];
}

/** Lay roads for `pid` along a fresh simple path; the last edge is placed through the engine (paid). */
function buildPath(s: GameState, pid: PlayerId, verts: number[]): { state: GameState; events: ReturnType<typeof act>['events'] } {
  const edges = pathEdges(s, verts);
  for (const e of edges.slice(0, -1)) putRoad(s, pid, e);
  const t = asTurn(s, pid);
  give(t, pid, COSTS.road);
  const r = act(t, pid, { type: 'placeRoad', edge: edges[edges.length - 1] });
  return { state: r.state, events: r.events };
}

describe('longest road length', () => {
  it('straight path; 5 takes the card (+2 VP), 4 does not', () => {
    const s = blankGame(3);
    const a = s.players[0].id;
    const v = s.board.vertices.find((x) => x.neighbors.length === 3)!.id;
    const four = buildPath(structuredClone(s), a, simplePath(s, v, 4));
    expect(P(four.state, a).longestRoadLength).toBe(4);
    expect(P(four.state, a).hasLongestRoad).toBe(false);
    const five = buildPath(structuredClone(s), a, simplePath(s, v, 5));
    expect(P(five.state, a).longestRoadLength).toBe(5);
    expect(P(five.state, a).hasLongestRoad).toBe(true);
    expect(eventsOf(five.events, 'longestRoad')[0]).toEqual({ type: 'longestRoad', player: a, length: 5 });
    expect(victoryPoints(five.state, a)).toBe(2);
  });

  it('cycle around a hex = 6; cycle + tail = 7; two hexes sharing an edge = 11', () => {
    const s = blankGame(2);
    const a = s.players[0].id;
    const t = interiorTile(s);
    for (const e of t.edges) putRoad(s, a, e);
    expect(longestRoadLength(s, a)).toBe(6);
    const v0 = t.vertices[0];
    const tail = s.board.vertices[v0].edges.find((e) => !t.edges.includes(e))!;
    putRoad(s, a, tail);
    expect(longestRoadLength(s, a)).toBe(7);

    const s2 = blankGame(2);
    const t1 = interiorTile(s2);
    const t2 = s2.board.tiles[t1.neighbors[0]];
    const edges = new Set([...t1.edges, ...t2.edges]);
    expect(edges.size).toBe(11);
    for (const e of edges) putRoad(s2, a, e);
    expect(longestRoadLength(s2, a)).toBe(11);
  });

  it('branches: longest is the two longest arms through the junction', () => {
    const s = blankGame(2);
    const a = s.players[0].id;
    const c = interiorTile(s).vertices[0];
    const [n1, n2, n3] = s.board.vertices[c].neighbors;
    const used = new Set<number>([c]);
    const arm = (first: number, len: number) => {
      const avoid = new Set([...used]);
      const p = simplePath(s, first, len - 1, avoid);
      p.forEach((x) => used.add(x));
      return [c, ...p];
    };
    const arm3 = arm(n1, 3);
    const arm2 = arm(n2, 2);
    const arm1 = arm(n3, 1);
    for (const p of [arm3, arm2, arm1]) for (const e of pathEdges(s, p)) putRoad(s, a, e);
    expect(longestRoadLength(s, a)).toBe(5);
  });

  it('opponent building at the end of a path does not shorten it; own settlement in the middle does not break it', () => {
    const s = blankGame(2);
    const [a, b] = s.players.map((p) => p.id);
    const v = interiorTile(s).vertices[0];
    const p = simplePath(s, v, 6);
    for (const e of pathEdges(s, p)) putRoad(s, a, e);
    putSettlement(s, b, p[6]);
    expect(longestRoadLength(s, a)).toBe(6);
    putSettlement(s, a, p[3]);
    expect(longestRoadLength(s, a)).toBe(6);
  });

  it('a road cannot be built through an opponent building', () => {
    const s = blankGame(2);
    const [a, b] = s.players.map((p) => p.id);
    const p = simplePath(s, interiorTile(s).vertices[0], 2);
    putRoad(s, a, pathEdges(s, p)[0]);
    putSettlement(s, b, p[1]);
    const t = asTurn(s, a);
    give(t, a, COSTS.road);
    expect(rejects(t, a, { type: 'placeRoad', edge: pathEdges(s, p)[1] })).toMatch(/connect/);
  });
});

describe('longest road holder changes', () => {
  /** a has a 7-road path; returns the path and a breakable vertex index with a free third edge. */
  function setup7(n = 4) {
    const s = blankGame(n);
    const ids = s.players.map((p) => p.id);
    const a = ids[0];
    const start = interiorTile(s).vertices[0];
    const p = simplePath(s, start, 7);
    const i = [3, 4, 2, 5].find(
      (k) => s.board.vertices[p[k]].neighbors.length === 3 && s.board.vertices[p[k]].neighbors.some((x) => !p.includes(x)),
    )!;
    const x = s.board.vertices[p[i]].neighbors.find((y) => !p.includes(y))!;
    const r = buildPath(s, a, p);
    return { s: r.state, ids, a, p, i, x };
  }

  /** Lay a path of `len` for pid avoiding `avoid` (and neighbours of it). */
  function otherPath(s: GameState, pid: PlayerId, len: number, avoid: Set<number>) {
    const block = new Set<number>();
    for (const v of avoid) {
      block.add(v);
      for (const n of s.board.vertices[v].neighbors) block.add(n);
    }
    for (const v of s.board.vertices) {
      if (block.has(v.id)) continue;
      try {
        const path = simplePath(s, v.id, len, block);
        for (const e of pathEdges(s, path)) putRoad(s, pid, e);
        path.forEach((y) => avoid.add(y));
        return path;
      } catch {
        /* try next */
      }
    }
    throw new Error('no room');
  }

  /** `pid` settles on vertex v through the engine (with a road to it). */
  function settleBreak(s: GameState, pid: PlayerId, v: number, x: number) {
    const t = asTurn(s, pid);
    putRoad(t, pid, t.board.edges.find((e) => e.vertices.includes(v) && e.vertices.includes(x))!.id);
    give(t, pid, COSTS.settlement);
    return act(t, pid, { type: 'placeSettlement', vertex: v });
  }

  it('broken below 5 with nobody else ≥ 5 → nobody holds it', () => {
    const { s, ids, a, p, i, x } = setup7();
    expect(P(s, a).hasLongestRoad).toBe(true);
    const r = settleBreak(s, ids[1], p[i], x);
    expect(P(r.state, a).longestRoadLength).toBe(Math.max(i, 7 - i));
    expect(P(r.state, a).hasLongestRoad).toBe(false);
    expect(eventsOf(r.events, 'longestRoad')[0]).toEqual({ type: 'longestRoad', player: null, length: 0 });
  });

  it('broken, holder still ≥ everyone and ≥ 5 → keeps it', () => {
    const s = blankGame(3);
    const [a, b] = s.players.map((p) => p.id);
    const start = interiorTile(s).vertices[0];
    const p = simplePath(s, start, 9);
    let st = buildPath(s, a, p).state;
    // b breaks at vertex 2 (segments 2 and 7) via a free third edge
    const k = [2, 3, 6, 7].find((j) => s.board.vertices[p[j]].neighbors.some((y) => !p.includes(y)))!;
    const x = s.board.vertices[p[k]].neighbors.find((y) => !p.includes(y))!;
    const r = settleBreak(st, b, p[k], x);
    expect(P(r.state, a).longestRoadLength).toBe(Math.max(k, 9 - k));
    expect(P(r.state, a).hasLongestRoad).toBe(true);
    expect(eventsOf(r.events, 'longestRoad')).toHaveLength(0);
    st = r.state;
  });

  it('broken: a unique other player with ≥ 5 takes it', () => {
    const { s, ids, a, p, i, x } = setup7();
    const b = ids[1];
    const avoid = new Set<number>([...p, x]);
    otherPath(s, b, 5, avoid);
    const r = settleBreak(s, ids[2], p[i], x);
    expect(P(r.state, b).hasLongestRoad).toBe(true);
    expect(P(r.state, a).hasLongestRoad).toBe(false);
    expect(eventsOf(r.events, 'longestRoad')[0]).toEqual({ type: 'longestRoad', player: b, length: 5 });
  });

  it('broken: two others tied at the max → nobody holds it', () => {
    const { s, ids, a, p, i, x } = setup7();
    const [, b, c, d] = ids;
    const avoid = new Set<number>([...p, x]);
    otherPath(s, b, 5, avoid);
    otherPath(s, c, 5, avoid);
    const r = settleBreak(s, d, p[i], x);
    expect(r.state.players.some((q) => q.hasLongestRoad)).toBe(false);
    expect(P(r.state, a).hasLongestRoad).toBe(false);
    expect(eventsOf(r.events, 'longestRoad')[0]).toMatchObject({ player: null });
  });

  it('tie keeps the holder; strictly more takes it', () => {
    const s = blankGame(2);
    const [a, b] = s.players.map((p) => p.id);
    const avoid = new Set<number>();
    const pa = simplePath(s, interiorTile(s).vertices[0], 5);
    let st = buildPath(s, a, pa).state;
    pa.forEach((v) => {
      avoid.add(v);
      st.board.vertices[v].neighbors.forEach((n) => avoid.add(n));
    });
    // b: a 6-long path far away; place 5 then the 6th through the engine.
    let pb: number[] | null = null;
    for (const v of st.board.vertices) {
      if (avoid.has(v.id)) continue;
      try {
        pb = simplePath(st, v.id, 6, avoid);
        break;
      } catch {
        /* next */
      }
    }
    const eb = pathEdges(st, pb!);
    for (const e of eb.slice(0, 4)) putRoad(st, b, e);
    let t = asTurn(st, b);
    give(t, b, COSTS.road);
    const r5 = act(t, b, { type: 'placeRoad', edge: eb[4] });
    expect(P(r5.state, b).longestRoadLength).toBe(5);
    expect(P(r5.state, a).hasLongestRoad).toBe(true);
    expect(eventsOf(r5.events, 'longestRoad')).toHaveLength(0);
    t = structuredClone(r5.state);
    give(t, b, COSTS.road);
    const r6 = act(t, b, { type: 'placeRoad', edge: eb[5] });
    expect(P(r6.state, b).hasLongestRoad).toBe(true);
    expect(P(r6.state, a).hasLongestRoad).toBe(false);
    expect(eventsOf(r6.events, 'longestRoad')[0]).toEqual({ type: 'longestRoad', player: b, length: 6 });
    st = r6.state;
  });

  it('with no holder, two players tied at ≥ 5 → nobody; first to exceed takes it', () => {
    const { s, ids, p, i, x } = setup7(4);
    const [a, b, c, d] = ids;
    const avoid = new Set<number>([...p, x]);
    const pb = otherPath(s, b, 5, avoid);
    otherPath(s, c, 5, avoid);
    let st = settleBreak(s, d, p[i], x).state;
    expect(st.players.some((q) => q.hasLongestRoad)).toBe(false);
    // b extends to 6 → takes it
    const end = pb[pb.length - 1];
    const ext = st.board.vertices[end].edges.find((e) => st.roads[e] === undefined && st.board.edges[e].vertices.every((v) => !st.buildings[v]));
    expect(ext).toBeDefined();
    const t = asTurn(st, b);
    give(t, b, COSTS.road);
    const r = act(t, b, { type: 'placeRoad', edge: ext! });
    expect(P(r.state, b).longestRoadLength).toBe(6);
    expect(P(r.state, b).hasLongestRoad).toBe(true);
    expect(eventsOf(r.events, 'longestRoad')[0]).toEqual({ type: 'longestRoad', player: b, length: 6 });
    expect(P(r.state, a).hasLongestRoad).toBe(false);
  });
});
