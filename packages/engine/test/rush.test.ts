import { describe, expect, it } from 'vitest';
import {
  applySystem,
  COSTS,
  counts,
  legalRoadEdges,
  pendingActors,
  playerView,
  whatCanIDo,
  type GameState,
  type SystemAction,
} from '../src/index';
import { act, blankGame, checkConservation, eventsOf, forceRoll, give, giveDev, P, putRoad, putSettlement, rejects, setHand } from './helpers';

function rushGame(n = 4, extra = {}): GameState {
  const s = blankGame(n, { mode: 'rush', friendlyRobber: false, ...extra });
  expect(s.phase).toBe('rush');
  return s;
}

function sys(s: GameState, a: SystemAction) {
  const r = applySystem(s, a);
  if (!r.ok) throw new Error(r.error);
  return r;
}

function freeVertex(s: GameState, skip = 0): number {
  return s.board.vertices.filter((v) => !s.buildings[v.id] && !v.neighbors.some((n) => s.buildings[n]))[skip].id;
}

describe('rush: dice', () => {
  it('rushRoll rolls for the next robber seat; production as classic; no turns', () => {
    const s = rushGame();
    forceRoll(s, 2, 2);
    const r = sys(s, { type: 'rushRoll' });
    expect(eventsOf(r.events, 'diceRolled')[0]).toEqual({ type: 'diceRolled', player: s.players[0].id, dice: [2, 2] });
    expect(eventsOf(r.events, 'resourcesProduced')).toHaveLength(1);
    expect(r.state.phase).toBe('rush');
    expect(r.state.rush!.rolls).toBe(1);
    expect(applySystem(blankGame(3), { type: 'rushRoll' }).ok).toBe(false);
  });

  it('votes: when every connected player has voted the dice roll; votes reset', () => {
    let s = rushGame(4);
    const ids = s.players.map((p) => p.id);
    s = act(s, ids[0], { type: 'voteRoll' }).state;
    expect(rejects(s, ids[0], { type: 'voteRoll' })).toMatch(/already/);
    const r1 = act(s, ids[1], { type: 'voteRoll' });
    expect(eventsOf(r1.events, 'rollVoted')[0]).toEqual({ type: 'rollVoted', player: ids[1], votes: 2, needed: 4 });
    s = act(r1.state, ids[2], { type: 'voteRoll' }).state;
    const last = act(s, ids[3], { type: 'voteRoll' });
    expect(eventsOf(last.events, 'diceRolled')).toHaveLength(1);
    expect(last.state.rush!.votes).toEqual([]);
    expect(last.state.rush!.rolls).toBe(1);
  });

  it('disconnected players are not needed; a disconnect can complete the vote', () => {
    let s = rushGame(3);
    const ids = s.players.map((p) => p.id);
    s = sys(s, { type: 'setConnected', player: ids[2], connected: false }).state;
    s = act(s, ids[0], { type: 'voteRoll' }).state;
    const r = act(s, ids[1], { type: 'voteRoll' });
    expect(eventsOf(r.events, 'rollVoted')[0].needed).toBe(2);
    expect(eventsOf(r.events, 'diceRolled')).toHaveLength(1);
    let t = rushGame(3);
    t = act(t, ids[0], { type: 'voteRoll' }).state;
    t = act(t, ids[1], { type: 'voteRoll' }).state;
    const d = sys(t, { type: 'setConnected', player: ids[2], connected: false });
    expect(eventsOf(d.events, 'diceRolled')).toHaveLength(1);
  });

  it('the robber alternates seats on each 7; others keep acting while it moves', () => {
    let s = rushGame(4);
    const ids = s.players.map((p) => p.id);
    const movers: string[] = [];
    for (let i = 0; i < 5; i++) {
      forceRoll(s, 3, 4);
      const r = sys(s, { type: 'rushRoll' });
      const mover = r.state.rush!.robber!.player;
      movers.push(mover);
      expect(eventsOf(r.events, 'robberTurn')[0]).toEqual({ type: 'robberTurn', player: mover, reason: 'seven' });
      expect(eventsOf(r.events, 'diceRolled')[0].player).toBe(mover);
      expect(pendingActors(r.state)).toEqual([mover]);
      // rolling is blocked while the robber is pending; voting too
      expect(applySystem(r.state, { type: 'rushRoll' }).ok).toBe(false);
      expect(rejects(r.state, ids.find((x) => x !== mover)!, { type: 'voteRoll' })).toBeTruthy();
      // someone else can act meanwhile
      const other = ids.find((x) => x !== mover)!;
      const o = structuredClone(r.state);
      setHand(o, other, { brick: 4 });
      expect(act(o, other, { type: 'bankTrade', give: counts({ brick: 4 }), get: counts({ ore: 1 }) }).ok).toBe(true);
      // the mover is locked until they move
      const m = structuredClone(r.state);
      setHand(m, mover, { brick: 4 });
      expect(rejects(m, mover, { type: 'bankTrade', give: counts({ brick: 4 }), get: counts({ ore: 1 }) })).toBeTruthy();
      const tile = r.state.board.tiles.find((t) => t.id !== r.state.robber)!.id;
      s = act(r.state, mover, { type: 'moveRobber', tile }).state;
      expect(s.rush!.robber).toBeNull();
    }
    expect(movers).toEqual([ids[0], ids[1], ids[2], ids[3], ids[0]]);
  });
});

describe('rush: parallel play', () => {
  it('anyone builds / buys / trades at any time, interleaved, with no turn order', () => {
    let s = rushGame(3);
    const [a, b, c] = s.players.map((p) => p.id);
    const va = freeVertex(s);
    putSettlement(s, a, va);
    const vb = freeVertex(s);
    putSettlement(s, b, vb);
    give(s, a, { brick: 2, lumber: 2 });
    give(s, b, COSTS.city);
    give(s, c, { ...COSTS.devCard, brick: 4 });
    s = act(s, a, { type: 'placeRoad', edge: legalRoadEdges(s, a)[0] }).state;
    s = act(s, c, { type: 'buyDevCard' }).state;
    s = act(s, b, { type: 'placeCity', vertex: vb }).state;
    s = act(s, c, { type: 'bankTrade', give: counts({ brick: 4 }), get: counts({ grain: 1 }) }).state;
    s = act(s, a, { type: 'placeRoad', edge: legalRoadEdges(s, a)[0] }).state;
    expect(P(s, a).roadsLeft).toBe(13);
    expect(s.buildings[vb].kind).toBe('city');
    expect(P(s, c).devCardsBoughtThisTurn).toHaveLength(1);
    for (const id of [a, b, c]) expect(whatCanIDo(playerView(s, id), id).canRoll).toBe(false);
    checkConservation(s);
  });

  it('conflict on the same vertex: first wins, second rejected', () => {
    let s = rushGame(3);
    const [a, b] = s.players.map((p) => p.id);
    // a vertex x with two neighbours y1, y2 two edges from anything; a reaches x via y1, b via y2.
    const x = freeVertex(s, 5);
    const [y1, y2] = s.board.vertices[x].neighbors;
    const edgeOf = (p: number, q: number) => s.board.edges.find((e) => e.vertices.includes(p) && e.vertices.includes(q))!.id;
    putRoad(s, a, edgeOf(x, y1));
    putRoad(s, b, edgeOf(x, y2));
    give(s, a, COSTS.settlement);
    give(s, b, COSTS.settlement);
    s = act(s, b, { type: 'placeSettlement', vertex: x }).state;
    expect(rejects(s, a, { type: 'placeSettlement', vertex: x })).toMatch(/occupied|close/);
  });

  it('road building gives free roads placed in parallel with other actions', () => {
    let s = rushGame(3);
    const [a, b] = s.players.map((p) => p.id);
    const v = freeVertex(s);
    putSettlement(s, a, v);
    giveDev(s, a, 'roadBuilding');
    s = act(s, a, { type: 'playRoadBuilding' }).state;
    expect(s.freeRoads[a]).toBe(2);
    expect(s.phase).toBe('rush');
    setHand(s, b, { wool: 4 });
    s = act(s, b, { type: 'bankTrade', give: counts({ wool: 4 }), get: counts({ ore: 1 }) }).state;
    const r = act(s, a, { type: 'placeRoad', edge: legalRoadEdges(s, a)[0] });
    expect(eventsOf(r.events, 'built')[0].free).toBe(true);
    s = act(r.state, a, { type: 'placeRoad', edge: legalRoadEdges(r.state, a)[0] }).state;
    expect(s.freeRoads[a]).toBeUndefined();
    expect(P(s, a).resources).toEqual(counts({}));
    // next road costs again
    expect(rejects(s, a, { type: 'placeRoad', edge: legalRoadEdges(s, a)[0] })).toMatch(/Not enough/);
  });
});

describe('rush: development cards', () => {
  it('one dev card per player per roll; resets on roll; other players unaffected', () => {
    let s = rushGame(3);
    const [a, b] = s.players.map((p) => p.id);
    giveDev(s, a, 'monopoly');
    giveDev(s, a, 'yearOfPlenty');
    giveDev(s, b, 'monopoly');
    s = act(s, a, { type: 'playMonopoly', resource: 'ore' }).state;
    expect(rejects(s, a, { type: 'playYearOfPlenty', resources: ['ore', 'wool'] })).toMatch(/since the last roll/);
    expect(act(s, b, { type: 'playMonopoly', resource: 'wool' }).ok).toBe(true);
    forceRoll(s, 1, 1);
    s = sys(s, { type: 'rushRoll' }).state;
    expect(act(s, a, { type: 'playYearOfPlenty', resources: ['ore', 'wool'] }).ok).toBe(true);
  });

  it('cards bought since the last roll are not playable until the next roll', () => {
    let s = rushGame(3);
    const [a, b] = s.players.map((p) => p.id);
    s.devDeck.push('monopoly');
    give(s, a, COSTS.devCard);
    s = act(s, a, { type: 'buyDevCard' }).state;
    expect(s.rush!.boughtSinceRoll[a]).toEqual(['monopoly']);
    expect(rejects(s, a, { type: 'playMonopoly', resource: 'ore' })).toMatch(/can't be played yet/);
    // views only show your own bought-since-roll cards
    expect(playerView(s, b).rush!.boughtSinceRoll).toEqual({});
    expect(playerView(s, a).rush!.boughtSinceRoll).toEqual({ [a]: ['monopoly'] });
    forceRoll(s, 1, 1);
    s = sys(s, { type: 'rushRoll' }).state;
    expect(s.rush!.boughtSinceRoll).toEqual({});
    expect(P(s, a).devCards).toEqual(['monopoly']);
    expect(act(s, a, { type: 'playMonopoly', resource: 'ore' }).ok).toBe(true);
  });

  it('knight gives the player the robber; illegal while a robber move is pending', () => {
    let s = rushGame(3);
    const [a, b] = s.players.map((p) => p.id);
    giveDev(s, a, 'knight');
    giveDev(s, b, 'knight');
    const r = act(s, a, { type: 'playKnight' });
    expect(r.state.rush!.robber).toEqual({ player: a, step: 'move', candidates: [] });
    expect(eventsOf(r.events, 'robberTurn')[0]).toMatchObject({ player: a, reason: 'knight' });
    expect(rejects(r.state, b, { type: 'playKnight' })).toMatch(/already pending/);
    // pending 7-robber also blocks knights
    s = rushGame(3);
    giveDev(s, b, 'knight');
    forceRoll(s, 3, 4);
    s = sys(s, { type: 'rushRoll' }).state;
    expect(s.rush!.robber!.player).toBe(a);
    expect(rejects(s, b, { type: 'playKnight' })).toMatch(/already pending/);
  });

  it('steal step with several candidates', () => {
    let s = rushGame(3);
    const [a, b, c] = s.players.map((p) => p.id);
    const tile = s.board.tiles.find((t) => t.id !== s.robber)!;
    putSettlement(s, b, tile.vertices[0]);
    putSettlement(s, c, tile.vertices[3]);
    setHand(s, b, { ore: 1 });
    setHand(s, c, { wool: 1 });
    giveDev(s, a, 'knight');
    s = act(s, a, { type: 'playKnight' }).state;
    s = act(s, a, { type: 'moveRobber', tile: tile.id }).state;
    expect(s.rush!.robber).toEqual({ player: a, step: 'steal', candidates: [b, c] });
    expect(rejects(s, b, { type: 'steal', victim: c })).toBeTruthy();
    const r = act(s, a, { type: 'steal', victim: c });
    expect(P(r.state, a).resources.wool).toBe(1);
    expect(r.state.rush!.robber).toBeNull();
  });
});

describe('rush: discard lock', () => {
  it('while anyone owes a discard everyone else is locked; then the robber goes to the next seat', () => {
    let s = rushGame(3);
    const [a, b, c] = s.players.map((p) => p.id);
    setHand(s, b, { ore: 10 }); // > 9 → 5
    setHand(s, c, { brick: 4, wool: 4 }); // 8: no discard but wants to trade
    giveDev(s, c, 'monopoly');
    forceRoll(s, 3, 4);
    const r = sys(s, { type: 'rushRoll' });
    s = r.state;
    expect(s.pendingDiscards).toEqual({ [b]: 5 });
    expect(pendingActors(s)).toEqual([b]);
    expect(rejects(s, c, { type: 'bankTrade', give: counts({ brick: 4 }), get: counts({ ore: 1 }) })).toBeTruthy();
    expect(rejects(s, c, { type: 'offerTrade', give: counts({ brick: 1 }), get: counts({ ore: 1 }) })).toBeTruthy();
    expect(rejects(s, c, { type: 'playMonopoly', resource: 'ore' })).toBeTruthy();
    expect(rejects(s, c, { type: 'voteRoll' })).toBeTruthy();
    expect(rejects(s, a, { type: 'moveRobber', tile: s.board.tiles.find((t) => t.id !== s.robber)!.id })).toBeTruthy();
    expect(applySystem(s, { type: 'rushRoll' }).ok).toBe(false);
    expect(whatCanIDo(playerView(s, c), c).canBankTrade).toBe(false);
    const d = act(s, b, { type: 'discard', resources: counts({ ore: 5 }) });
    expect(eventsOf(d.events, 'robberTurn')[0]).toMatchObject({ player: a, reason: 'seven' });
    expect(act(d.state, c, { type: 'bankTrade', give: counts({ brick: 4 }), get: counts({ ore: 1 }) }).ok).toBe(true);
    expect(d.state.rush!.nextRobberSeat).toBe(1);
  });
});

describe('rush: trades', () => {
  it('anyone may offer; no counter-offers; declines close; expiry closes', () => {
    let s = rushGame(3);
    const [a, b, c] = s.players.map((p) => p.id);
    setHand(s, a, { brick: 2 });
    setHand(s, b, { ore: 2 });
    setHand(s, c, { wool: 2 });
    // b (not "current") offers
    let r = act(s, b, { type: 'offerTrade', give: counts({ ore: 1 }), get: counts({ wool: 1 }) });
    const id = r.state.trades[0].id;
    expect(r.state.trades[0].to).toEqual([a, c]);
    expect(rejects(r.state, a, { type: 'offerTrade', give: counts({ brick: 1 }), get: counts({ ore: 1 }), counterTo: id })).toMatch(/counter/);
    s = act(r.state, a, { type: 'respondTrade', offerId: id, response: 'decline' }).state;
    expect(rejects(s, a, { type: 'respondTrade', offerId: id, response: 'accept' })).toMatch(/declined/);
    r = act(s, c, { type: 'respondTrade', offerId: id, response: 'decline' });
    expect(r.state.trades).toEqual([]);
    expect(eventsOf(r.events, 'tradeCancelled')[0]).toMatchObject({ offerId: id, reason: 'declined' });
    // accepted & confirmed
    s = act(r.state, c, { type: 'offerTrade', give: counts({ wool: 1 }), get: counts({ brick: 1 }), to: [a] }).state;
    const id2 = s.trades[0].id;
    s = act(s, a, { type: 'respondTrade', offerId: id2, response: 'accept' }).state;
    s = act(s, c, { type: 'confirmTrade', offerId: id2, withPlayer: a }).state;
    expect(P(s, c).resources).toEqual(counts({ wool: 1, brick: 1 }));
    // expiry
    s = act(s, a, { type: 'offerTrade', give: counts({ brick: 1 }), get: counts({ ore: 1 }) }).state;
    const ex = sys(s, { type: 'expireTrade', offerId: s.trades[0].id });
    expect(ex.state.trades).toEqual([]);
    expect(eventsOf(ex.events, 'tradeCancelled')[0]).toMatchObject({ reason: 'expired' });
    expect(applySystem(ex.state, { type: 'expireTrade', offerId: 'gone' }).ok).toBe(false);
  });
});

describe('rush: winning', () => {
  it('any player wins immediately when reaching the target', () => {
    const s = rushGame(3, { victoryPoints: 3 });
    const [a, b] = s.players.map((p) => p.id);
    const v1 = freeVertex(s);
    putSettlement(s, b, v1);
    const v2 = freeVertex(s);
    putSettlement(s, b, v2);
    const v3 = freeVertex(s);
    putRoad(s, b, s.board.vertices[v3].edges[0]);
    give(s, b, COSTS.settlement);
    const r = act(s, b, { type: 'placeSettlement', vertex: v3 });
    expect(r.state.phase).toBe('gameOver');
    expect(r.state.winner).toBe(b);
    expect(rejects(r.state, a, { type: 'voteRoll' })).toBeTruthy();
    expect(applySystem(r.state, { type: 'rushRoll' }).ok).toBe(false);
  });

  it('a VP card bought wins immediately', () => {
    const s = rushGame(2, { victoryPoints: 3 });
    const [a] = s.players.map((p) => p.id);
    putSettlement(s, a, freeVertex(s), 'city');
    s.devDeck.push('victoryPoint');
    give(s, a, COSTS.devCard);
    const r = act(s, a, { type: 'buyDevCard' });
    expect(r.state.winner).toBe(a);
  });
});
