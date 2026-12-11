import { describe, expect, it } from 'vitest';
import { autoAction, legalRoadEdges, legalSettlementVertices, RESOURCES, tileResource, totalCards } from '../src/index';
import { act, cur, eventsOf, newGame, P, rejects } from './helpers';

describe('setup', () => {
  it('seats are shuffled with the game RNG and are reproducible', () => {
    const a = newGame(4, {}, 'seed-a');
    const b = newGame(4, {}, 'seed-a');
    expect(a.players.map((p) => p.id)).toEqual(b.players.map((p) => p.id));
    expect(a.players.map((p) => p.seat)).toEqual([0, 1, 2, 3]);
    const orders = new Set<string>();
    for (let i = 0; i < 20; i++) orders.add(newGame(4, {}, i).players.map((p) => p.id).join());
    expect(orders.size).toBeGreaterThan(1);
    // Robber on the (first) desert.
    expect(a.board.tiles[a.robber].kind).toBe('desert');
    const ext = newGame(6, { map: 'extended' }, 3);
    expect(ext.robber).toBe(ext.board.tiles.find((t) => t.kind === 'desert')!.id);
    expect(ext.bank.ore).toBe(24);
    expect(ext.devDeck.length).toBe(34);
    expect(a.devDeck.length).toBe(25);
  });

  it('follows snake order 0..N-1, N-1..0, settlement then road', () => {
    for (const n of [2, 3, 4, 5, 6]) {
      let s = newGame(n, n > 4 ? { map: 'extended' } : {}, n);
      const seats: number[] = [];
      while (s.phase === 'setup') {
        expect(s.setup!.step).toBe('settlement');
        seats.push(s.currentPlayer);
        const p = cur(s);
        s = act(s, p, autoAction(s, p)!).state;
        expect(s.setup!.step).toBe('road');
        expect(cur(s)).toBe(p);
        s = act(s, p, autoAction(s, p)!).state;
      }
      const expected = [...Array(n).keys(), ...[...Array(n).keys()].reverse()];
      expect(seats).toEqual(expected);
      expect(s.phase).toBe('preRoll');
      expect(s.turn).toBe(1);
      expect(s.currentPlayer).toBe(0);
      expect(s.log.at(-1)!.event).toEqual({ type: 'turnStarted', player: s.players[0].id, turn: 1 });
    }
  });

  it('enforces the distance rule and occupied vertices', () => {
    let s = newGame(3);
    const p0 = cur(s);
    const v = 10;
    s = act(s, p0, { type: 'placeSettlement', vertex: v }).state;
    s = act(s, p0, { type: 'placeRoad', edge: s.board.vertices[v].edges[0] }).state;
    const p1 = cur(s);
    expect(rejects(s, p1, { type: 'placeSettlement', vertex: v })).toMatch(/close|occupied/i);
    for (const n of s.board.vertices[v].neighbors) {
      expect(rejects(s, p1, { type: 'placeSettlement', vertex: n })).toMatch(/close/i);
    }
    expect(legalSettlementVertices(s, p1)).not.toContain(v);
    for (const n of s.board.vertices[v].neighbors) expect(legalSettlementVertices(s, p1)).not.toContain(n);
    // Two away is fine.
    const two = s.board.vertices[s.board.vertices[v].neighbors[0]].neighbors.find(
      (x) => x !== v && !s.board.vertices[v].neighbors.includes(x),
    )!;
    expect(legalSettlementVertices(s, p1)).toContain(two);
  });

  it('road must touch the settlement just placed; order is enforced; only the current player acts', () => {
    let s = newGame(3);
    const p0 = cur(s);
    const other = s.players[1].id;
    expect(rejects(s, p0, { type: 'placeRoad', edge: 0 })).toMatch(/can't build a road/);
    expect(rejects(s, other, { type: 'placeSettlement', vertex: 0 })).toBeTruthy();
    s = act(s, p0, { type: 'placeSettlement', vertex: 20 }).state;
    expect(rejects(s, p0, { type: 'placeSettlement', vertex: 40 })).toBeTruthy();
    const touching = s.board.vertices[20].edges;
    const notTouching = s.board.edges.find((e) => !e.vertices.includes(20))!.id;
    expect(rejects(s, p0, { type: 'placeRoad', edge: notTouching })).toMatch(/touch/);
    expect(legalRoadEdges(s, p0).sort()).toEqual([...touching].sort());
    const r = act(s, p0, { type: 'placeRoad', edge: touching[0] });
    expect(eventsOf(r.events, 'built')[0]).toMatchObject({ piece: 'road', at: touching[0], free: true });
  });

  it('second settlement pays one of each adjacent non-desert resource; first pays nothing', () => {
    let s = newGame(2, {}, 7);
    const order = s.players.map((p) => p.id);
    // round 1
    for (let i = 0; i < 2; i++) {
      const p = cur(s);
      const r = act(s, p, autoAction(s, p)!);
      expect(eventsOf(r.events, 'setupResources')).toHaveLength(0);
      s = act(r.state, p, autoAction(r.state, p)!).state;
      expect(totalCards(P(s, p).resources)).toBe(0);
    }
    // round 2: seat 1 first; choose a vertex touching the desert if possible to test exclusion
    const p = cur(s);
    expect(p).toBe(order[1]);
    const legal = legalSettlementVertices(s, p);
    const desert = s.board.tiles.find((t) => t.kind === 'desert')!.id;
    const v = legal.find((x) => s.board.vertices[x].tiles.includes(desert) && s.board.vertices[x].tiles.length === 3) ?? legal[0];
    const r = act(s, p, { type: 'placeSettlement', vertex: v });
    const expected = s.board.vertices[v].tiles.map((t) => tileResource(s.board.tiles[t].kind)).filter((x) => x !== null);
    const ev = eventsOf(r.events, 'setupResources')[0];
    expect(ev.player).toBe(p);
    expect(ev.payouts.map((x) => x.resource).sort()).toEqual([...expected].sort());
    const hand = P(r.state, p).resources;
    expect(totalCards(hand)).toBe(expected.length);
    for (const res of RESOURCES) expect(hand[res]).toBe(expected.filter((x) => x === res).length);
    expect(P(r.state, p).stats.resourcesGained).toEqual(hand);
    expect(r.state.bank.brick + hand.brick).toBe(19);
  });

  it('rush setup ends in phase rush (no turns)', () => {
    let s = newGame(4, { mode: 'rush' });
    while (s.phase === 'setup') s = act(s, cur(s), autoAction(s, cur(s))!).state;
    expect(s.phase).toBe('rush');
    expect(rejects(s, s.players[0].id, { type: 'rollDice' })).toMatch(/timer/);
    expect(rejects(s, s.players[0].id, { type: 'endTurn' })).toMatch(/no turns/i);
  });

  it('createGame validates player counts', () => {
    expect(() => newGame(5, { map: 'base' })).toThrow();
    expect(() => newGame(1)).toThrow();
    expect(() => newGame(5, { mode: 'rush' })).toThrow(); // rush forces the base map
  });
});
