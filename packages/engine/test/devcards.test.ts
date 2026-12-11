import { describe, expect, it } from 'vitest';
import { canPlayDevCard, legalRoadEdges, totalCards, victoryPoints, type GameState } from '../src/index';
import {
  act,
  blankGame,
  checkConservation,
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

/** Classic game in `main` for the current player, friendly robber off. */
function mainGame(n = 3): GameState {
  const s = blankGame(n, { friendlyRobber: false });
  return rollTo(s, 1, 1).state; // 2: tiny production at most; board is empty anyway
}

describe('buying development cards', () => {
  it('pays wool+grain+ore, takes the top card into devCardsBoughtThisTurn; merged at end of turn', () => {
    const s = mainGame();
    const a = cur(s);
    setHand(s, a, { wool: 1, grain: 1, ore: 1 });
    const top = s.devDeck[s.devDeck.length - 1];
    const r = act(s, a, { type: 'buyDevCard' });
    expect(P(r.state, a).devCardsBoughtThisTurn).toEqual([top]);
    expect(P(r.state, a).devCards).toEqual([]);
    expect(totalCards(P(r.state, a).resources)).toBe(0);
    expect(r.state.devDeck.length).toBe(s.devDeck.length - 1);
    expect(eventsOf(r.events, 'devCardBought')[0]).toEqual({ type: 'devCardBought', player: a, card: top });
    expect(P(r.state, a).stats.devCardsBought).toBe(1);
    const end = act(r.state, a, { type: 'endTurn' }).state;
    expect(P(end, a).devCards).toEqual([top]);
    expect(P(end, a).devCardsBoughtThisTurn).toEqual([]);
  });

  it('rejects without resources, empty deck, or in preRoll', () => {
    const pre = blankGame(3);
    setHand(pre, cur(pre), { wool: 1, grain: 1, ore: 1 });
    expect(rejects(pre, cur(pre), { type: 'buyDevCard' })).toBeTruthy();
    const s = mainGame();
    const a = cur(s);
    expect(rejects(s, a, { type: 'buyDevCard' })).toMatch(/Not enough/);
    setHand(s, a, { wool: 1, grain: 1, ore: 1 });
    s.devDeck = [];
    expect(rejects(s, a, { type: 'buyDevCard' })).toMatch(/No development cards left/);
  });

  it('a VP card counts immediately (hidden) and can win on the spot', () => {
    const s = mainGame();
    const a = cur(s);
    s.settings.victoryPoints = 3;
    const v = s.board.vertices.find((x) => x.neighbors.length === 3)!;
    putSettlement(s, a, v.id);
    putSettlement(s, a, s.board.vertices.find((x) => x.id !== v.id && !v.neighbors.includes(x.id) && x.id !== v.id && !x.neighbors.includes(v.id))!.id);
    s.devDeck.push('victoryPoint');
    setHand(s, a, { wool: 1, grain: 1, ore: 1 });
    const r = act(s, a, { type: 'buyDevCard' });
    expect(victoryPoints(r.state, a)).toBe(3);
    expect(r.state.phase).toBe('gameOver');
    expect(r.state.winner).toBe(a);
    expect(eventsOf(r.events, 'gameOver')[0].points[a]).toBe(3);
  });
});

describe('playing development cards', () => {
  it("can't play a card the turn it was bought; can next turn", () => {
    let s = mainGame();
    const a = cur(s);
    s.devDeck.push('monopoly');
    setHand(s, a, { wool: 1, grain: 1, ore: 1 });
    s = act(s, a, { type: 'buyDevCard' }).state;
    expect(canPlayDevCard(s, a, 'monopoly')).toBe(false);
    expect(rejects(s, a, { type: 'playMonopoly', resource: 'ore' })).toMatch(/turn you bought it/);
    // cycle round to a's next turn
    s = act(s, a, { type: 'endTurn' }).state;
    while (cur(s) !== a) {
      s = rollTo(s, 1, 1).state;
      s = act(s, cur(s), { type: 'endTurn' }).state;
    }
    expect(canPlayDevCard(s, a, 'monopoly')).toBe(true);
    expect(act(s, a, { type: 'playMonopoly', resource: 'ore' }).ok).toBe(true);
  });

  it('only one dev card per turn', () => {
    const s = mainGame();
    const a = cur(s);
    giveDev(s, a, 'monopoly');
    giveDev(s, a, 'yearOfPlenty');
    const r = act(s, a, { type: 'playMonopoly', resource: 'wool' });
    expect(r.state.devCardPlayedThisTurn).toBe(true);
    expect(rejects(r.state, a, { type: 'playYearOfPlenty', resources: ['ore', 'ore'] })).toMatch(/already played/);
    expect(canPlayDevCard(r.state, a, 'yearOfPlenty')).toBe(false);
  });

  it("not on other players' turns, and VP cards are never played", () => {
    const s = mainGame();
    const b = s.players[1].id;
    giveDev(s, b, 'knight');
    expect(rejects(s, b, { type: 'playKnight' })).toBeTruthy();
    expect(canPlayDevCard(s, b, 'victoryPoint')).toBe(false);
  });

  it('knight before rolling: robber, steal, then back to preRoll and roll', () => {
    const s = blankGame(3, { friendlyRobber: false });
    const [a, b] = s.players.map((p) => p.id);
    giveDev(s, a, 'knight');
    const tile = s.board.tiles.find((t) => t.id !== s.robber)!;
    putSettlement(s, b, tile.vertices[0]);
    setHand(s, b, { grain: 2 });
    const r = act(s, a, { type: 'playKnight' });
    expect(r.state.phase).toBe('moveRobber');
    expect(r.state.returnPhase).toBe('preRoll');
    expect(eventsOf(r.events, 'robberTurn')[0]).toEqual({ type: 'robberTurn', player: a, reason: 'knight' });
    const r2 = act(r.state, a, { type: 'moveRobber', tile: tile.id });
    expect(eventsOf(r2.events, 'stolen')[0].resource).toBe('grain');
    expect(r2.state.phase).toBe('preRoll');
    expect(r2.state.returnPhase).toBeNull();
    expect(rollTo(r2.state, 2, 3).state.phase).toBe('main');
  });

  it('knight after rolling returns to main', () => {
    const s = mainGame();
    const a = cur(s);
    giveDev(s, a, 'knight');
    const r = act(s, a, { type: 'playKnight' });
    expect(r.state.phase).toBe('moveRobber');
    const t = r.state.board.tiles.find((x) => x.id !== r.state.robber)!.id;
    expect(act(r.state, a, { type: 'moveRobber', tile: t }).state.phase).toBe('main');
  });

  it('largest army: 3 knights takes it; equal does not steal it; strictly more does', () => {
    let s = mainGame(2);
    const [a, b] = s.players.map((p) => p.id);
    const playKnight = (st: GameState, p: string) => {
      st = structuredClone(st);
      giveDev(st, p, 'knight');
      st.currentPlayer = P(st, p).seat;
      st.phase = 'main';
      st.devCardPlayedThisTurn = false;
      const r = act(st, p, { type: 'playKnight' });
      const t = r.state.board.tiles.find((x) => x.id !== r.state.robber)!.id;
      return { st: act(r.state, p, { type: 'moveRobber', tile: t }).state, events: r.events };
    };
    let r = playKnight(s, a);
    r = playKnight(r.st, a);
    expect(P(r.st, a).hasLargestArmy).toBe(false);
    r = playKnight(r.st, a);
    expect(eventsOf(r.events, 'largestArmy')[0]).toEqual({ type: 'largestArmy', player: a, knights: 3 });
    expect(P(r.st, a).hasLargestArmy).toBe(true);
    expect(victoryPoints(r.st, a)).toBe(2);
    for (let i = 0; i < 3; i++) r = playKnight(r.st, b);
    expect(P(r.st, a).hasLargestArmy).toBe(true);
    expect(eventsOf(r.events, 'largestArmy')).toHaveLength(0);
    r = playKnight(r.st, b);
    expect(P(r.st, b).hasLargestArmy).toBe(true);
    expect(P(r.st, a).hasLargestArmy).toBe(false);
    expect(eventsOf(r.events, 'largestArmy')[0]).toMatchObject({ player: b, knights: 4 });
    s = r.st;
    checkConservation(s);
  });

  describe('road building', () => {
    function rbGame() {
      const s = mainGame();
      const a = cur(s);
      const v = s.board.vertices.find((x) => x.neighbors.length === 3)!.id;
      putSettlement(s, a, v);
      giveDev(s, a, 'roadBuilding');
      return { s, a, v };
    }

    it('places 2 free roads with normal rules, then returns to main', () => {
      const { s, a, v } = rbGame();
      const r = act(s, a, { type: 'playRoadBuilding' });
      expect(r.state.phase).toBe('roadBuilding');
      expect(r.state.freeRoads[a]).toBe(2);
      expect(rejects(r.state, a, { type: 'endTurn' })).toBeTruthy();
      expect(rejects(r.state, a, { type: 'placeSettlement', vertex: 0 })).toBeTruthy();
      const far = r.state.board.edges.find((e) => !e.vertices.includes(v))!.id;
      expect(rejects(r.state, a, { type: 'placeRoad', edge: far })).toMatch(/connect/);
      const e1 = s.board.vertices[v].edges[0];
      const r1 = act(r.state, a, { type: 'placeRoad', edge: e1 });
      expect(eventsOf(r1.events, 'built')[0]).toMatchObject({ piece: 'road', free: true });
      expect(r1.state.phase).toBe('roadBuilding');
      const e2 = legalRoadEdges(r1.state, a)[0];
      const r2 = act(r1.state, a, { type: 'placeRoad', edge: e2 });
      expect(r2.state.phase).toBe('main');
      expect(r2.state.freeRoads[a]).toBeUndefined();
      expect(totalCards(P(r2.state, a).resources)).toBe(0);
      expect(P(r2.state, a).roadsLeft).toBe(13);
    });

    it('played before rolling returns to preRoll', () => {
      const s = blankGame(3);
      const a = cur(s);
      const v = s.board.vertices.find((x) => x.neighbors.length === 3)!.id;
      putSettlement(s, a, v);
      giveDev(s, a, 'roadBuilding');
      let st = act(s, a, { type: 'playRoadBuilding' }).state;
      st = act(st, a, { type: 'placeRoad', edge: legalRoadEdges(st, a)[0] }).state;
      st = act(st, a, { type: 'placeRoad', edge: legalRoadEdges(st, a)[0] }).state;
      expect(st.phase).toBe('preRoll');
    });

    it('with only 1 road piece left: places 1 and ends', () => {
      const { s, a } = rbGame();
      P(s, a).roadsLeft = 1; // (pretend 14 are elsewhere; conservation not checked here)
      const r = act(s, a, { type: 'playRoadBuilding' });
      expect(r.state.freeRoads[a]).toBe(1);
      const r1 = act(r.state, a, { type: 'placeRoad', edge: legalRoadEdges(r.state, a)[0] });
      expect(r1.state.phase).toBe('main');
      expect(r1.state.freeRoads[a]).toBeUndefined();
    });

    it('with exactly 1 legal edge: the road is placed; ends automatically when no edge is left', () => {
      const { s, a, v } = rbGame();
      // Block all but one edge around v with opponent roads, and make the far end of the free edge a dead end.
      const b = s.players.find((p) => p.id !== a)!.id;
      const [keep, ...block] = s.board.vertices[v].edges;
      for (const e of block) putRoad(s, b, e);
      const far = s.board.edges[keep].vertices.find((x) => x !== v)!;
      // opponent settlement at the far end → can't extend through it
      putSettlement(s, b, far);
      expect(legalRoadEdges({ ...s, phase: 'main' }, a)).toEqual([keep]);
      const r = act(s, a, { type: 'playRoadBuilding' });
      const r1 = act(r.state, a, { type: 'placeRoad', edge: keep });
      expect(r1.state.phase).toBe('main');
      expect(r1.state.freeRoads[a]).toBeUndefined();
    });

    it('with 0 legal edges or 0 road pieces the card cannot be played', () => {
      const { s, a } = rbGame();
      const s2 = structuredClone(s);
      P(s2, a).roadsLeft = 0;
      expect(canPlayDevCard(s2, a, 'roadBuilding')).toBe(false);
      expect(rejects(s2, a, { type: 'playRoadBuilding' })).toMatch(/No roads left/);
      const s3 = structuredClone(s);
      s3.buildings = {};
      expect(canPlayDevCard(s3, a, 'roadBuilding')).toBe(false);
      expect(rejects(s3, a, { type: 'playRoadBuilding' })).toMatch(/No place/);
    });

    it('free roads still count for longest road', () => {
      const { s, a, v } = rbGame();
      const path = pathEdges(s, simplePath(s, v, 5));
      for (const e of path.slice(0, 3)) putRoad(s, a, e);
      const r = act(s, a, { type: 'playRoadBuilding' });
      const r1 = act(r.state, a, { type: 'placeRoad', edge: path[3] });
      const r2 = act(r1.state, a, { type: 'placeRoad', edge: path[4] });
      expect(P(r2.state, a).hasLongestRoad).toBe(true);
    });
  });

  describe('year of plenty', () => {
    it('takes two resources (same or different) from the bank', () => {
      const s = mainGame();
      const a = cur(s);
      giveDev(s, a, 'yearOfPlenty');
      const r = act(s, a, { type: 'playYearOfPlenty', resources: ['ore', 'ore'] });
      expect(P(r.state, a).resources.ore).toBe(2);
      expect(eventsOf(r.events, 'yearOfPlenty')[0]).toEqual({ type: 'yearOfPlenty', player: a, resources: ['ore', 'ore'] });
      const s2 = mainGame();
      giveDev(s2, cur(s2), 'yearOfPlenty');
      const r2 = act(s2, cur(s2), { type: 'playYearOfPlenty', resources: ['brick', 'wool'] });
      expect(P(r2.state, cur(s2)).resources).toMatchObject({ brick: 1, wool: 1 });
    });

    it('both must be available in the bank; invalid input rejected', () => {
      const s = mainGame();
      const [a, b] = s.players.map((p) => p.id);
      giveDev(s, a, 'yearOfPlenty');
      setHand(s, b, { ore: 18 }); // bank has 1 ore
      expect(rejects(s, a, { type: 'playYearOfPlenty', resources: ['ore', 'ore'] })).toMatch(/bank/);
      expect(act(s, a, { type: 'playYearOfPlenty', resources: ['ore', 'wool'] }).ok).toBe(true);
      expect(rejects(s, a, { type: 'playYearOfPlenty', resources: ['ore'] as never })).toBeTruthy();
      expect(rejects(s, a, { type: 'playYearOfPlenty', resources: ['gold', 'ore'] as never })).toBeTruthy();
      // Rejected plays don't consume the card.
      expect(P(s, a).devCards).toContain('yearOfPlenty');
    });

    it('cannot be played when the bank holds fewer than 2 cards', () => {
      const s = mainGame(2);
      const [a, b] = s.players.map((p) => p.id);
      giveDev(s, a, 'yearOfPlenty');
      setHand(s, b, { brick: 19, lumber: 19, wool: 19, grain: 19, ore: 18 });
      expect(canPlayDevCard(s, a, 'yearOfPlenty')).toBe(false);
    });
  });

  it('monopoly takes every card of that resource from every other player', () => {
    const s = mainGame(4);
    const [a, b, c, d] = s.players.map((p) => p.id);
    giveDev(s, a, 'monopoly');
    setHand(s, a, { wool: 1 });
    setHand(s, b, { wool: 3, ore: 1 });
    setHand(s, c, { ore: 2 });
    setHand(s, d, { wool: 1 });
    const r = act(s, a, { type: 'playMonopoly', resource: 'wool' });
    expect(P(r.state, a).resources.wool).toBe(5);
    expect(P(r.state, b).resources).toMatchObject({ wool: 0, ore: 1 });
    expect(eventsOf(r.events, 'monopoly')[0]).toEqual({ type: 'monopoly', player: a, resource: 'wool', taken: { [b]: 3, [d]: 1 }, total: 4 });
    expect(eventsOf(r.events, 'devCardPlayed')[0]).toEqual({ type: 'devCardPlayed', player: a, card: 'monopoly' });
    expect(rejects(s, a, { type: 'playMonopoly', resource: 'gold' as never })).toBeTruthy();
    checkConservation(r.state);
  });

  it('dev cards cannot be played in discard/robber phases', () => {
    const s = blankGame(3, { friendlyRobber: false });
    const a = cur(s);
    giveDev(s, a, 'monopoly');
    giveDev(s, a, 'knight');
    const st = rollTo(s, 3, 4).state;
    expect(st.phase).toBe('moveRobber');
    expect(rejects(st, a, { type: 'playMonopoly', resource: 'ore' })).toBeTruthy();
    expect(rejects(st, a, { type: 'playKnight' })).toBeTruthy();
    void give;
  });
});
