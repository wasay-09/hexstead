import { describe, expect, it } from 'vitest';
import { COSTS, pendingActors, playerView, victoryPoints, whatCanIDo, type GameState } from '../src/index';
import {
  act,
  blankGame,
  cur,
  eventsOf,
  give,
  giveDev,
  P,
  pathEdges,
  putRoad,
  putSettlement,
  rejects,
  rollTo,
  setHand,
  simplePath,
} from './helpers';

function freeVertices(s: GameState, n: number): number[] {
  const out: number[] = [];
  for (const v of s.board.vertices) {
    if (out.length === n) break;
    if (s.buildings[v.id] || v.neighbors.some((x) => s.buildings[x] || out.includes(x)) || out.includes(v.id)) continue;
    out.push(v.id);
  }
  return out;
}

describe('turn flow', () => {
  it('endTurn: next seat, turn+1, preRoll; dice cleared; dev flag reset', () => {
    let s = rollTo(blankGame(3), 2, 3).state;
    const a = cur(s);
    giveDev(s, a, 'monopoly');
    s = act(s, a, { type: 'playMonopoly', resource: 'ore' }).state;
    const r = act(s, a, { type: 'endTurn' });
    expect(r.state.currentPlayer).toBe(1);
    expect(r.state.turn).toBe(2);
    expect(r.state.phase).toBe('preRoll');
    expect(r.state.dice).toBeNull();
    expect(r.state.devCardPlayedThisTurn).toBe(false);
    expect(r.events.map((e) => e.type)).toEqual(['turnEnded', 'turnStarted']);
    // wraps around
    let t = r.state;
    for (let i = 0; i < 2; i++) t = act(rollTo(t, 2, 3).state, cur(t), { type: 'endTurn' }).state;
    expect(t.currentPlayer).toBe(0);
    expect(t.turn).toBe(4);
  });

  it('pendingActors per phase', () => {
    const s = blankGame(3, { friendlyRobber: false });
    const [a, b, c] = s.players.map((p) => p.id);
    expect(pendingActors(s)).toEqual([a]);
    setHand(s, c, { ore: 9 });
    setHand(s, b, { ore: 8 });
    const d = rollTo(s, 3, 4).state;
    expect(pendingActors(d)).toEqual([b, c]);
  });

  it('log has an entry for every event, numbered in order', () => {
    let s = blankGame(3);
    const before = s.log.length;
    const r = rollTo(s, 3, 3);
    expect(r.state.log.slice(before).map((l) => l.event)).toEqual(r.events);
    const ns = r.state.log.map((l) => l.n);
    for (let i = 1; i < ns.length; i++) expect(ns[i]).toBe(ns[i - 1] + 1);
    s = r.state;
  });

  it('applyAction is pure (input untouched) and rejects garbage', () => {
    const s = rollTo(blankGame(3), 2, 3).state;
    const a = cur(s);
    setHand(s, a, { brick: 5, lumber: 5, wool: 5, grain: 5, ore: 5 });
    const snapshot = JSON.stringify(s);
    act(s, a, { type: 'buyDevCard' });
    act(s, a, { type: 'endTurn' });
    act(s, a, { type: 'bankTrade', give: { brick: 4, lumber: 0, wool: 0, grain: 0, ore: 0 }, get: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 1 } });
    expect(JSON.stringify(s)).toBe(snapshot);
    expect(rejects(s, a, null as never)).toMatch(/Malformed/);
    expect(rejects(s, a, { type: 'nope' } as never)).toMatch(/Unknown/);
    expect(rejects(s, 'ghost', { type: 'endTurn' })).toMatch(/Unknown player/);
    expect(rejects(s, a, { type: 'placeSettlement', vertex: 9999 })).toMatch(/Invalid vertex/);
    expect(rejects(s, a, { type: 'placeRoad', edge: -1 })).toMatch(/Invalid edge/);
    expect(rejects(s, a, { type: 'moveRobber', tile: 1.5 })).toMatch(/Invalid tile/);
  });
});

describe('winning', () => {
  it('current player reaching the target wins immediately; gameOver reveals everything', () => {
    const s = rollTo(blankGame(3, { victoryPoints: 4 }), 2, 3).state;
    const [a, b] = s.players.map((p) => p.id);
    const [v1, v2, v3] = freeVertices(s, 3);
    putSettlement(s, a, v1);
    putSettlement(s, a, v2, 'city');
    putRoad(s, a, s.board.vertices[v3].edges[0]);
    giveDev(s, b, 'victoryPoint');
    give(s, a, COSTS.settlement);
    const r = act(s, a, { type: 'placeSettlement', vertex: v3 });
    expect(r.state.phase).toBe('gameOver');
    expect(r.state.winner).toBe(a);
    const go = eventsOf(r.events, 'gameOver')[0];
    expect(go.points).toEqual({ [a]: 4, [b]: 1, [s.players[2].id]: 0 });
    expect(rejects(r.state, a, { type: 'endTurn' })).toMatch(/over/);
    const view = playerView(r.state, b);
    const pa = view.players.find((p) => p.id === a)!;
    expect(pa.stats).toBeDefined();
    expect(view.players.find((p) => p.id === b)!.revealedDevCards).toEqual(['victoryPoint']);
    expect(pa.revealedResources).toBeDefined();
    expect(pendingActors(r.state)).toEqual([]);
  });

  it('only on your own turn: a player who reaches the target on another turn wins at the start of theirs', () => {
    const s = rollTo(blankGame(3, { victoryPoints: 3 }), 2, 3).state;
    const [a, b] = s.players.map((p) => p.id);
    // b: 2 public VP + a hidden VP card bought... simulate the hidden card arriving out of turn
    const [v1, v2] = freeVertices(s, 2);
    putSettlement(s, b, v1);
    putSettlement(s, b, v2);
    giveDev(s, b, 'victoryPoint');
    expect(victoryPoints(s, b)).toBe(3);
    // a acts: b doesn't win
    setHand(s, a, { ore: 4 });
    const t = act(s, a, { type: 'bankTrade', give: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 4 }, get: { brick: 1, lumber: 0, wool: 0, grain: 0, ore: 0 } });
    expect(t.state.phase).toBe('main');
    const e = act(t.state, a, { type: 'endTurn' });
    expect(e.state.phase).toBe('gameOver');
    expect(e.state.winner).toBe(b);
    expect(e.events.map((x) => x.type)).toEqual(['turnEnded', 'turnStarted', 'gameOver']);
  });

  it('gaining longest road on someone else’s turn does not end the game until your turn', () => {
    // b holds 3 VP worth of buildings + gets LR when a breaks c's... simpler: a breaks nothing; c's road
    // is broken by a so b becomes unique longest on a's turn.
    const s = rollTo(blankGame(3, { victoryPoints: 5 }), 2, 3).state;
    const [a, b, c] = s.players.map((p) => p.id);
    // c: 7-road path holding LR; b: a 5-road path elsewhere + 3 settlements (3 VP).
    const pc = simplePath(s, s.board.tiles.find((t) => t.vertices.every((v) => s.board.vertices[v].neighbors.length === 3))!.vertices[0], 7);
    for (const e of pathEdges(s, pc)) putRoad(s, c, e);
    P(s, c).hasLongestRoad = true;
    P(s, c).longestRoadLength = 7;
    const block = new Set<number>();
    for (const v of pc) {
      block.add(v);
      for (const n of s.board.vertices[v].neighbors) block.add(n);
    }
    let pb: number[] = [];
    for (const v of s.board.vertices) {
      if (block.has(v.id)) continue;
      try {
        pb = simplePath(s, v.id, 5, block);
        break;
      } catch {
        /* next */
      }
    }
    for (const e of pathEdges(s, pb)) putRoad(s, b, e);
    putSettlement(s, b, pb[0]);
    putSettlement(s, b, pb[2]);
    putSettlement(s, b, pb[5]);
    expect(victoryPoints(s, b)).toBe(3);
    // a breaks c's road at a vertex with a free third edge
    const k = [3, 4, 2, 5].find((j) => s.board.vertices[pc[j]].neighbors.some((y) => !pc.includes(y) && !s.buildings[y]))!;
    const x = s.board.vertices[pc[k]].neighbors.find((y) => !pc.includes(y))!;
    putRoad(s, a, s.board.edges.find((e) => e.vertices.includes(pc[k]) && e.vertices.includes(x))!.id);
    give(s, a, COSTS.settlement);
    const r = act(s, a, { type: 'placeSettlement', vertex: pc[k] });
    expect(P(r.state, b).hasLongestRoad).toBe(true);
    expect(victoryPoints(r.state, b)).toBe(5);
    expect(r.state.phase).toBe('main'); // not b's turn
    const e = act(r.state, a, { type: 'endTurn' });
    expect(e.state.winner).toBe(b);
  });
});

describe('special build phase (extended map)', () => {
  function sbGame() {
    const s = rollTo(blankGame(5, { map: 'extended' }), 2, 3).state;
    return { s, ids: s.players.map((p) => p.id) };
  }

  it('only on the extended map, only by non-current players, no duplicates', () => {
    const base = rollTo(blankGame(4), 2, 3).state;
    expect(rejects(base, base.players[1].id, { type: 'requestSpecialBuild' })).toMatch(/extended/);
    const { s, ids } = sbGame();
    expect(rejects(s, ids[0], { type: 'requestSpecialBuild' })).toBeTruthy();
    const r = act(s, ids[2], { type: 'requestSpecialBuild' });
    expect(eventsOf(r.events, 'specialBuildRequested')[0].player).toBe(ids[2]);
    expect(rejects(r.state, ids[2], { type: 'requestSpecialBuild' })).toMatch(/already/);
    expect(whatCanIDo(playerView(r.state, ids[3]), ids[3]).canRequestSpecialBuild).toBe(true);
    // also allowed before the roll
    const pre = blankGame(5, { map: 'extended' });
    expect(act(pre, pre.players[1].id, { type: 'requestSpecialBuild' }).ok).toBe(true);
  });

  it('builders go in seat order after the ender, may build & buy, no trades / dev plays / winning', () => {
    let { s, ids } = sbGame();
    s.settings.victoryPoints = 3;
    // requests in order 1? use 4 then 1 then 3 → seat order after 0: 1, 3, 4
    for (const p of [ids[4], ids[1], ids[3]]) s = act(s, p, { type: 'requestSpecialBuild' }).state;
    const r = act(s, ids[0], { type: 'endTurn' });
    expect(r.state.phase).toBe('specialBuild');
    expect(r.state.specialBuilder).toBe(ids[1]);
    expect(r.state.specialBuildQueue).toEqual([ids[3], ids[4]]);
    expect(eventsOf(r.events, 'specialBuildStarted')[0].player).toBe(ids[1]);
    expect(pendingActors(r.state)).toEqual([ids[1]]);
    let st = r.state;
    const b = ids[1];
    // b builds a settlement giving them 3 VP: no win during special build
    const [v1, v2, v3] = freeVertices(st, 3);
    putSettlement(st, b, v1);
    putSettlement(st, b, v2);
    putRoad(st, b, st.board.vertices[v3].edges[0]);
    give(st, b, COSTS.settlement);
    give(st, b, COSTS.devCard);
    give(st, b, { brick: 4 });
    giveDev(st, b, 'monopoly');
    st = act(st, b, { type: 'placeSettlement', vertex: v3 }).state;
    expect(victoryPoints(st, b)).toBe(3);
    expect(st.phase).toBe('specialBuild');
    st = act(st, b, { type: 'buyDevCard' }).state;
    expect(rejects(st, b, { type: 'playMonopoly', resource: 'ore' })).toBeTruthy();
    expect(rejects(st, b, { type: 'bankTrade', give: { brick: 4, lumber: 0, wool: 0, grain: 0, ore: 0 }, get: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 1 } })).toBeTruthy();
    expect(rejects(st, b, { type: 'offerTrade', give: { brick: 1, lumber: 0, wool: 0, grain: 0, ore: 0 }, get: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 1 } })).toBeTruthy();
    expect(rejects(st, b, { type: 'rollDice' })).toBeTruthy();
    expect(rejects(st, ids[3], { type: 'endTurn' })).toMatch(/not your special build/);
    expect(rejects(st, ids[3], { type: 'placeCity', vertex: v1 })).toBeTruthy();
    // b ends; next builder 3, then 4, then seat 1's normal turn — where b wins at turn start.
    st = act(st, b, { type: 'endTurn' }).state;
    expect(P(st, b).devCardsBoughtThisTurn).toEqual([]);
    expect(st.specialBuilder).toBe(ids[3]);
    st = act(st, ids[3], { type: 'endTurn' }).state;
    expect(st.specialBuilder).toBe(ids[4]);
    const last = act(st, ids[4], { type: 'endTurn' });
    expect(last.events.map((e) => e.type)).toEqual(['turnStarted', 'gameOver']);
    expect(last.state.winner).toBe(b);
    expect(last.state.turn).toBe(2);
  });

  it('without requests endTurn goes straight to the next turn; queue resets each turn', () => {
    let { s, ids } = sbGame();
    s = act(s, ids[0], { type: 'endTurn' }).state;
    expect(s.phase).toBe('preRoll');
    s = act(s, ids[2], { type: 'requestSpecialBuild' }).state;
    s = rollTo(s, 2, 3).state;
    s = act(s, ids[1], { type: 'endTurn' }).state;
    expect(s.specialBuilder).toBe(ids[2]);
    s = act(s, ids[2], { type: 'endTurn' }).state;
    expect(s.phase).toBe('preRoll');
    expect(s.currentPlayer).toBe(2);
    expect(s.specialBuildQueue).toEqual([]);
  });

  it('the ender’s own next seat can special-build before their turn', () => {
    let { s, ids } = sbGame();
    s = act(s, ids[1], { type: 'requestSpecialBuild' }).state;
    s = act(s, ids[0], { type: 'endTurn' }).state;
    expect(s.specialBuilder).toBe(ids[1]);
    s = act(s, ids[1], { type: 'endTurn' }).state;
    expect(cur(s)).toBe(ids[1]);
    expect(s.phase).toBe('preRoll');
  });

  it('can request during discard / robber phases', () => {
    const s = blankGame(5, { map: 'extended', friendlyRobber: false });
    const ids = s.players.map((p) => p.id);
    setHand(s, ids[2], { ore: 8 });
    const st = rollTo(s, 3, 4).state;
    expect(st.phase).toBe('discard');
    expect(act(st, ids[3], { type: 'requestSpecialBuild' }).ok).toBe(true);
    const mv = act(st, ids[2], { type: 'discard', resources: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 4 } }).state;
    expect(mv.phase).toBe('moveRobber');
    expect(act(mv, ids[4], { type: 'requestSpecialBuild' }).ok).toBe(true);
  });
});

