import { describe, expect, it } from 'vitest';
import { tileResource, totalCards, type Resource } from '../src/index';
import { act, blankGame, checkConservation, cur, eventsOf, P, putSettlement, rollTo, setHand, tilesWithNumber } from './helpers';

describe('production', () => {
  it('settlements get 1, cities 2, merged per (tile, player); robber blocks', () => {
    const s = blankGame(3);
    const [a, b, c] = s.players.map((p) => p.id);
    const tile = tilesWithNumber(s, 8)[0];
    const res = tileResource(s.board.tiles[tile].kind)!;
    const vs = s.board.tiles[tile].vertices; // 6 vertices, 0,2,4 pairwise non-adjacent
    putSettlement(s, a, vs[0]);
    putSettlement(s, b, vs[2], 'city');
    putSettlement(s, a, vs[4], 'city');
    const r = rollTo(s, 4, 4);
    const ev = eventsOf(r.events, 'resourcesProduced')[0];
    const onTile = ev.payouts.filter((p) => p.tile === tile);
    expect(onTile).toContainEqual({ player: a, tile, resource: res, count: 3 });
    expect(onTile).toContainEqual({ player: b, tile, resource: res, count: 2 });
    expect(onTile.find((p) => p.player === c)).toBeUndefined();
    expect(P(r.state, a).resources[res]).toBeGreaterThanOrEqual(3);
    expect(P(r.state, a).stats.resourcesGained[res]).toBe(P(r.state, a).resources[res]);
    expect(r.state.phase).toBe('main');
    expect(r.state.diceHistory).toEqual([8]);
    checkConservation(r.state);

    // Robber on the tile blocks it.
    const s2 = blankGame(3);
    putSettlement(s2, a, vs[0]);
    s2.robber = tile;
    const r2 = rollTo(s2, 4, 4);
    const ev2 = eventsOf(r2.events, 'resourcesProduced')[0];
    expect(ev2.blocked).toEqual([tile]);
    expect(ev2.payouts.filter((p) => p.tile === tile)).toEqual([]);
    expect(P(r2.state, a).resources[res]).toBe(0);
  });

  it('every tile with the number produces (two 8 tiles)', () => {
    const s = blankGame(2);
    const [a] = s.players.map((p) => p.id);
    const [t1, t2] = tilesWithNumber(s, 8);
    putSettlement(s, a, s.board.tiles[t1].vertices[0]);
    const v2 = s.board.tiles[t2].vertices.find((v) => !s.board.tiles[t1].vertices.includes(v) && !s.board.vertices[v].neighbors.some((n) => s.buildings[n]))!;
    putSettlement(s, a, v2);
    const r = rollTo(s, 5, 3);
    const ev = eventsOf(r.events, 'resourcesProduced')[0];
    expect(new Set(ev.payouts.map((p) => p.tile))).toEqual(new Set([t1, t2]));
  });

  describe('bank shortage', () => {
    function shortageGame() {
      const s = blankGame(3);
      const [a, b, c] = s.players.map((p) => p.id);
      const tile = tilesWithNumber(s, 6)[0];
      const res = tileResource(s.board.tiles[tile].kind)! as Resource;
      const vs = s.board.tiles[tile].vertices;
      return { s, a, b, c, tile, res, vs };
    }

    it('one player owed: they get whatever is left', () => {
      const { s, a, c, tile, res, vs } = shortageGame();
      putSettlement(s, a, vs[0], 'city');
      putSettlement(s, a, vs[3], 'city'); // owed 4
      setHand(s, c, { [res]: 17 }); // bank has 2 left
      const r = rollTo(s, 3, 3);
      const ev = eventsOf(r.events, 'resourcesProduced')[0];
      expect(ev.shortages).toEqual([res]);
      expect(ev.payouts.filter((p) => p.tile === tile).reduce((x, p) => x + p.count, 0)).toBe(2);
      expect(P(r.state, a).resources[res]).toBe(2);
      expect(r.state.bank[res]).toBe(0);
      expect(eventsOf(r.events, 'bankShortage')).toEqual([{ type: 'bankShortage', resource: res }]);
      checkConservation(r.state);
    });

    it('several players owed: nobody gets that resource; other resources still pay', () => {
      const { s, a, b, c, tile, res, vs } = shortageGame();
      putSettlement(s, a, vs[0], 'city');
      putSettlement(s, b, vs[3], 'city'); // owed 2 + 2
      setHand(s, c, { [res]: 16 }); // bank has 3 < 4
      // another 6 tile with a different resource still pays
      const other = tilesWithNumber(s, 6).find((t) => t !== tile && tileResource(s.board.tiles[t].kind) !== res);
      let otherV: number | undefined;
      if (other !== undefined) {
        otherV = s.board.tiles[other].vertices.find(
          (v) => !s.buildings[v] && !s.board.vertices[v].neighbors.some((n) => s.buildings[n]) && !s.board.vertices[v].tiles.includes(tile),
        );
        if (otherV !== undefined) putSettlement(s, c, otherV);
      }
      const r = rollTo(s, 3, 3);
      const ev = eventsOf(r.events, 'resourcesProduced')[0];
      expect(ev.shortages).toEqual([res]);
      expect(ev.payouts.filter((p) => p.resource === res)).toEqual([]);
      expect(P(r.state, a).resources[res]).toBe(0);
      expect(P(r.state, b).resources[res]).toBe(0);
      expect(r.state.bank[res]).toBe(3);
      if (otherV !== undefined) {
        const otherRes = tileResource(s.board.tiles[other!].kind)!;
        expect(P(r.state, c).resources[otherRes]).toBe(1);
      }
      checkConservation(r.state);
    });

    it('exactly enough is not a shortage', () => {
      const { s, a, b, c, res, vs } = shortageGame();
      putSettlement(s, a, vs[0], 'city');
      putSettlement(s, b, vs[3]);
      setHand(s, c, { [res]: 16 }); // bank 3 == owed 3
      const r = rollTo(s, 3, 3);
      expect(eventsOf(r.events, 'resourcesProduced')[0].shortages).toEqual([]);
      expect(r.state.bank[res]).toBe(0);
      expect(totalCards(P(r.state, a).resources) + totalCards(P(r.state, b).resources)).toBe(3);
    });
  });

  it('cannot roll twice, or out of turn, or build before rolling', () => {
    const s = blankGame(3);
    const other = s.players[1].id;
    expect(() => act(s, other, { type: 'rollDice' })).toThrow();
    const r = rollTo(s, 2, 3);
    expect(() => act(r.state, cur(r.state), { type: 'rollDice' })).toThrow();
    expect(() => act(s, cur(s), { type: 'endTurn' })).toThrow(/Roll the dice first/);
  });
});
