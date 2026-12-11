import { seedFrom, type Rng } from '../src/rng';
import { describe, expect, it } from 'vitest';
import { legalRobberTiles, robberCandidates, totalCards, type GameState } from '../src/index';
import { act, blankGame, checkConservation, cur, eventsOf, forceRoll, giveDev, P, putRoad, putSettlement, rejects, setHand } from './helpers';

function sevenGame(n = 4, overrides = {}) {
  const s = blankGame(n, { friendlyRobber: false, ...overrides });
  forceRoll(s, 3, 4);
  return s;
}

/** A tile with no buildings around and not the robber's. */
function emptyTile(s: GameState): number {
  return s.board.tiles.find((t) => t.id !== s.robber && t.vertices.every((v) => !s.buildings[v]))!.id;
}

describe('sevens and discards', () => {
  it('players with MORE than the limit discard floor(half); default limit 7', () => {
    const s = sevenGame();
    const [a, b, c, d] = s.players.map((p) => p.id);
    setHand(s, a, { brick: 8 }); // 8 > 7 → 4
    setHand(s, b, { wool: 7 }); // exactly 7 → none
    setHand(s, c, { ore: 5, grain: 4 }); // 9 → 4
    setHand(s, d, { lumber: 11 }); // 11 → 5
    const r = act(s, a, { type: 'rollDice' });
    expect(r.state.phase).toBe('discard');
    expect(eventsOf(r.events, 'discardRequired')[0].players).toEqual({ [a]: 4, [c]: 4, [d]: 5 });
    let st = r.state;
    expect(rejects(st, b, { type: 'discard', resources: { brick: 0, lumber: 0, wool: 3, grain: 0, ore: 0 } })).toMatch(/don't need/);
    expect(rejects(st, a, { type: 'discard', resources: { brick: 3, lumber: 0, wool: 0, grain: 0, ore: 0 } })).toMatch(/exactly 4/);
    expect(rejects(st, c, { type: 'discard', resources: { brick: 4, lumber: 0, wool: 0, grain: 0, ore: 0 } })).toMatch(/don't have/);
    expect(rejects(st, a, { type: 'moveRobber', tile: emptyTile(st) })).toBeTruthy();
    // any order
    st = act(st, d, { type: 'discard', resources: { brick: 0, lumber: 5, wool: 0, grain: 0, ore: 0 } }).state;
    st = act(st, c, { type: 'discard', resources: { brick: 0, lumber: 0, wool: 0, grain: 1, ore: 3 } }).state;
    expect(st.phase).toBe('discard');
    const last = act(st, a, { type: 'discard', resources: { brick: 4, lumber: 0, wool: 0, grain: 0, ore: 0 } });
    expect(last.state.phase).toBe('moveRobber');
    expect(totalCards(P(last.state, a).resources)).toBe(4);
    expect(P(last.state, d).stats.resourcesLostToRobber).toBe(5);
    checkConservation(last.state);
  });

  it('custom discard limit', () => {
    const s = sevenGame(3, { discardLimit: 9 });
    const [a, b, c] = s.players.map((p) => p.id);
    setHand(s, a, { brick: 9 });
    setHand(s, b, { brick: 10 });
    setHand(s, c, { ore: 13 });
    const r = act(s, a, { type: 'rollDice' });
    expect(r.state.pendingDiscards).toEqual({ [b]: 5, [c]: 6 });
  });

  it('nobody over the limit → straight to moveRobber', () => {
    const s = sevenGame();
    const r = act(s, cur(s), { type: 'rollDice' });
    expect(r.state.phase).toBe('moveRobber');
    expect(eventsOf(r.events, 'discardRequired')).toHaveLength(0);
    expect(eventsOf(r.events, 'resourcesProduced')).toHaveLength(0);
  });
});

describe('robber and stealing', () => {
  function atRobber(n = 4, friendly = false) {
    const s = blankGame(n, { friendlyRobber: friendly });
    forceRoll(s, 3, 4);
    return s;
  }

  it('must move to a different tile; 0 candidates → nothingToSteal → main', () => {
    const s = atRobber();
    const a = cur(s);
    const st = act(s, a, { type: 'rollDice' }).state;
    expect(rejects(st, a, { type: 'moveRobber', tile: st.robber })).toMatch(/different/);
    expect(rejects(st, st.players[1].id, { type: 'moveRobber', tile: emptyTile(st) })).toBeTruthy();
    const t = emptyTile(st);
    const r = act(st, a, { type: 'moveRobber', tile: t });
    expect(r.state.robber).toBe(t);
    expect(r.events.map((e) => e.type)).toEqual(['robberMoved', 'nothingToSteal']);
    expect(r.state.phase).toBe('main');
  });

  it('single candidate → automatic steal of a random card; own buildings and empty hands ignored', () => {
    const s = atRobber();
    const [a, b, c] = s.players.map((p) => p.id);
    const tile = emptyTile(s);
    const vs = s.board.tiles[tile].vertices;
    putSettlement(s, a, vs[0]); // own: never a candidate
    putSettlement(s, b, vs[2]);
    putSettlement(s, c, vs[4]); // c has no cards
    setHand(s, b, { ore: 1 });
    const st = act(s, a, { type: 'rollDice' }).state;
    expect(robberCandidates(st, a, tile)).toEqual([b]);
    const r = act(st, a, { type: 'moveRobber', tile });
    const ev = eventsOf(r.events, 'stolen')[0];
    expect(ev).toEqual({ type: 'stolen', thief: a, victim: b, resource: 'ore' });
    expect(P(r.state, a).resources.ore).toBe(1);
    expect(P(r.state, b).resources.ore).toBe(0);
    expect(P(r.state, a).stats.resourcesStolen).toBe(1);
    expect(P(r.state, b).stats.resourcesLostToRobber).toBe(1);
    expect(r.state.phase).toBe('main');
    checkConservation(r.state);
  });

  it('multiple candidates → steal phase, choose victim', () => {
    const s = atRobber();
    const [a, b, c, d] = s.players.map((p) => p.id);
    const tile = emptyTile(s);
    const vs = s.board.tiles[tile].vertices;
    putSettlement(s, b, vs[0]);
    putSettlement(s, c, vs[3], 'city');
    setHand(s, b, { ore: 1 });
    setHand(s, c, { wool: 2, grain: 1 });
    setHand(s, d, { brick: 1 });
    const st = act(s, a, { type: 'rollDice' }).state;
    const r = act(st, a, { type: 'moveRobber', tile });
    expect(r.state.phase).toBe('steal');
    expect(rejects(r.state, a, { type: 'steal', victim: d })).toBeTruthy();
    expect(rejects(r.state, a, { type: 'steal', victim: a })).toBeTruthy();
    expect(rejects(r.state, b, { type: 'steal', victim: c })).toBeTruthy();
    expect(rejects(r.state, a, { type: 'endTurn' })).toBeTruthy();
    const r2 = act(r.state, a, { type: 'steal', victim: c });
    const ev = eventsOf(r2.events, 'stolen')[0];
    expect(['wool', 'grain']).toContain(ev.resource);
    expect(totalCards(P(r2.state, c).resources)).toBe(2);
    expect(r2.state.phase).toBe('main');
  });

  it('steal is roughly uniform over the victim’s cards', () => {
    const counts: Record<string, number> = {};
    for (let seed = 0; seed < 400; seed++) {
      const s = atRobber();
      s.rng = seedFrom(seed * 2654435761);
      const [a, b] = s.players.map((p) => p.id);
      const tile = emptyTile(s);
      putSettlement(s, b, s.board.tiles[tile].vertices[0]);
      setHand(s, b, { ore: 3, wool: 1 });
      const st = act(s, a, { type: 'rollDice' }).state;
      const ev = eventsOf(act(st, a, { type: 'moveRobber', tile }).events, 'stolen')[0];
      counts[ev.resource!] = (counts[ev.resource!] ?? 0) + 1;
    }
    expect(counts.ore).toBeGreaterThan(250);
    expect(counts.wool).toBeGreaterThan(60);
  });

  describe('friendly robber', () => {
    it('tiles touching a player with < 3 public VP are illegal; ≥ 3 are legal; own buildings never protect', () => {
      const s = atRobber(4, true);
      const [a, b, c] = s.players.map((p) => p.id);
      const tiles = s.board.tiles.filter((t) => t.id !== s.robber);
      const tB = tiles[0];
      const tC = tiles.find((t) => t.vertices.every((v) => !tB.vertices.includes(v) && !s.board.vertices[v].neighbors.some((n) => tB.vertices.includes(n))))!;
      putSettlement(s, b, tB.vertices[0]); // b: 1 VP → protected
      putSettlement(s, c, tC.vertices[0], 'city'); // c: 2 VP
      // c gets a hidden VP card: public VP still 2 → still protected
      giveDev(s, c, 'victoryPoint');
      putSettlement(s, a, tiles[tiles.length - 1].vertices[3]);
      const st = act(s, a, { type: 'rollDice' }).state;
      const legal = legalRobberTiles(st, a);
      expect(legal).not.toContain(tB.id);
      expect(legal).not.toContain(tC.id);
      expect(legal).toContain(tiles[tiles.length - 1].id); // own settlement there
      expect(rejects(st, a, { type: 'moveRobber', tile: tB.id })).toMatch(/Friendly/);
      // Give c a third public point: now legal and stealable.
      const s2 = structuredClone(st);
      const extra = s2.board.vertices.find((v) => !s2.buildings[v.id] && !v.neighbors.some((n) => s2.buildings[n]))!;
      putSettlement(s2, c, extra.id);
      setHand(s2, c, { brick: 1 });
      expect(legalRobberTiles(s2, a)).toContain(tC.id);
      expect(robberCandidates(s2, a, tC.id)).toEqual([c]);
    });

    /** Protect every tile but the robber's with a 1-VP building owned by a distinct non-seated id. */
    function protectEverything(s: GameState) {
      let i = 0;
      for (const t of s.board.tiles) {
        if (t.id === s.robber) continue;
        if (t.vertices.some((v) => s.buildings[v])) continue;
        s.buildings[t.vertices[0]] = { owner: `x${i++}`, kind: 'settlement' };
      }
    }

    it('no legal tile: a 7 skips the robber (stays put), emits friendlyRobberNoTiles, no steal', () => {
      const s = atRobber(3, true);
      const [a, b] = s.players.map((p) => p.id);
      setHand(s, b, { ore: 2 });
      protectEverything(s);
      expect(legalRobberTiles({ ...s, phase: 'moveRobber' }, a)).toEqual([]);
      const r = act(s, a, { type: 'rollDice' });
      expect(r.events.map((e) => e.type)).toEqual(['diceRolled', 'friendlyRobberNoTiles']);
      expect(r.state.phase).toBe('main');
      expect(r.state.robber).toBe(s.robber);
      expect(P(r.state, b).resources.ore).toBe(2);
    });

    it('no legal tile after discards: discard → main directly', () => {
      const s = atRobber(3, true);
      const [a, b] = s.players.map((p) => p.id);
      setHand(s, b, { ore: 8 });
      protectEverything(s);
      const st = act(s, a, { type: 'rollDice' }).state;
      expect(st.phase).toBe('discard');
      const r = act(st, b, { type: 'discard', resources: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 4 } });
      expect(r.events.map((e) => e.type)).toEqual(['discarded', 'friendlyRobberNoTiles']);
      expect(r.state.phase).toBe('main');
    });

    it('no legal tile: a knight is still played (counts), robber skipped, phase restored', () => {
      const s = atRobber(3, true);
      const a = cur(s);
      protectEverything(s);
      giveDev(s, a, 'knight');
      const r = act(s, a, { type: 'playKnight' });
      expect(r.events.map((e) => e.type)).toEqual(['devCardPlayed', 'friendlyRobberNoTiles']);
      expect(r.state.phase).toBe('preRoll');
      expect(P(r.state, a).playedKnights).toBe(1);
      expect(r.state.devCardPlayedThisTurn).toBe(true);
    });

    it('friendly robber off: protected tiles are legal', () => {
      const s = atRobber(3, false);
      const a = cur(s);
      protectEverything(s);
      const st = act(s, a, { type: 'rollDice' }).state;
      expect(st.phase).toBe('moveRobber');
      expect(legalRobberTiles(st, a)).toHaveLength(st.board.tiles.length - 1);
    });
  });
});
