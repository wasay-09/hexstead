import { describe, expect, it } from 'vitest';
import {
  autoAction,
  canPlayDevCard,
  counts,
  legalCityVertices,
  legalRoadEdges,
  legalRobberTiles,
  legalSettlementVertices,
  playerView,
  redactEvent,
  robberCandidates,
  tradeRatios,
  whatCanIDo,
  publicVictoryPoints,
  COSTS,
  canAfford,
  emptyCounts,
  totalCards,
  type GameEvent,
} from '../src/index';
import { act, autoSetup, blankGame, cur, eventsOf, forceRoll, give, giveDev, newGame, P, putSettlement, rollTo, setHand } from './helpers';

const FORBIDDEN = ['"rng"', '"devDeck"', '"diceState"', '"deck"', '"sevens"', '"rollers"', '"resources":{"brick"'];

describe('playerView hides private information', () => {
  it('opponent hand types, dev cards, deck, rng and dice internals never leak', () => {
    let s = autoSetup(newGame(4, { dice: 'balanced' }));
    for (let i = 0; i < 12; i++) {
      const p = cur(s);
      s = act(s, p, { type: 'rollDice' }).state;
      while (s.phase !== 'main') {
        // resolve discards / robber via autoAction-like simple choices
        const r = s.phase === 'discard' ? Object.keys(s.pendingDiscards)[0] : cur(s);
        s = act(s, r, autoAction(s, r)!).state;
      }
      setHand(s, p, { ...P(s, p).resources, wool: P(s, p).resources.wool + 1, grain: P(s, p).resources.grain + 1, ore: P(s, p).resources.ore + 1 });
      s = act(s, p, { type: 'buyDevCard' }).state;
      s = act(s, p, { type: 'endTurn' }).state;
    }
    const me = s.players[0].id;
    const v = playerView(s, me);
    expect(v.me).toBe(me);
    expect(v.hand!.resources).toEqual(P(s, me).resources);
    expect(v.hand!.victoryPoints).toBeGreaterThanOrEqual(2);
    for (const pl of v.players) {
      expect(pl).not.toHaveProperty('resources');
      expect(pl).not.toHaveProperty('devCards');
      expect(pl.stats).toBeUndefined();
      expect(pl.revealedDevCards).toBeUndefined();
      const real = P(s, pl.id);
      expect(pl.resourceCount).toBe(totalCards(real.resources));
      expect(pl.devCardCount).toBe(real.devCards.length + real.devCardsBoughtThisTurn.length);
    }
    const json = JSON.stringify({ ...v, hand: null, log: [] }) // log entries are checked one by one below;
    for (const k of FORBIDDEN) expect(json.includes(k), k).toBe(false);
    // bought cards in the log are redacted for others
    for (const l of v.log) {
      if (l.event.type === 'devCardBought' && l.event.player !== me) expect(l.event.card).toBeNull();
      if (l.event.type === 'stolen' && l.event.thief !== me && l.event.victim !== me) expect(l.event.resource).toBeNull();
      if (l.event.type === 'discarded') expect(l.event.resources).not.toBeNull(); // discards are public
    }
    expect(v.log.some((l) => l.event.type === 'devCardBought' && l.event.player === me && l.event.card !== null)).toBe(true);
    // spectator sees no hand at all
    const spec = playerView(s, null);
    expect(spec.me).toBeNull();
    expect(spec.hand).toBeNull();
    expect(playerView(s, 'stranger').me).toBeNull();
    expect(spec.deadline).toBeNull();
  });

  it('views are copies (mutating a view never touches the state)', () => {
    const s = blankGame(3);
    const v = playerView(s, s.players[0].id);
    v.bank!.ore = -1;
    v.buildings[0] = { owner: 'x', kind: 'city' };
    v.hand!.resources.brick = 99;
    expect(s.bank.ore).toBe(19);
    expect(s.buildings[0]).toBeUndefined();
    expect(P(s, s.players[0].id).resources.brick).toBe(0);
  });

  it('hideBankCards hides bank counts', () => {
    const s = blankGame(3, { hideBankCards: true });
    expect(playerView(s, s.players[0].id).bank).toBeNull();
    expect(playerView(blankGame(3), null).bank).toEqual(counts({ brick: 19, lumber: 19, wool: 19, grain: 19, ore: 19 }));
  });
});

describe('redactEvent', () => {
  const stolen: GameEvent = { type: 'stolen', thief: 'a', victim: 'b', resource: 'ore' };
  const bought: GameEvent = { type: 'devCardBought', player: 'a', card: 'knight' };
  const discarded: GameEvent = { type: 'discarded', player: 'a', resources: counts({ ore: 4 }), count: 4 };

  it('stolen resource only for thief and victim', () => {
    expect(redactEvent(stolen, 'a')).toEqual(stolen);
    expect(redactEvent(stolen, 'b')).toEqual(stolen);
    expect(redactEvent(stolen, 'c')).toEqual({ ...stolen, resource: null });
    expect(redactEvent(stolen, null)).toEqual({ ...stolen, resource: null });
  });

  it('bought card only for the buyer; discarded types only for the discarder', () => {
    expect(redactEvent(bought, 'a')).toEqual(bought);
    expect(redactEvent(bought, 'b')).toEqual({ ...bought, card: null });
    expect(redactEvent(discarded, 'b')).toEqual(discarded); // discards are public
    expect(redactEvent(discarded, 'a')).toEqual(discarded);
  });

  it('never mutates the input; public events pass through', () => {
    const copy = structuredClone(stolen);
    redactEvent(stolen, 'c');
    expect(stolen).toEqual(copy);
    const mono: GameEvent = { type: 'monopoly', player: 'a', resource: 'ore', taken: { b: 2 }, total: 2 };
    expect(redactEvent(mono, 'c')).toBe(mono);
  });

  it('engine events: stolen resource reaches thief & victim only', () => {
    const s = blankGame(3, { friendlyRobber: false });
    const [a, b, c] = s.players.map((p) => p.id);
    const tile = s.board.tiles.find((t) => t.id !== s.robber)!;
    putSettlement(s, b, tile.vertices[0]);
    setHand(s, b, { grain: 1 });
    forceRoll(s, 3, 4);
    const st = act(s, a, { type: 'rollDice' }).state;
    const r = act(st, a, { type: 'moveRobber', tile: tile.id });
    const ev = eventsOf(r.events, 'stolen')[0];
    expect(redactEvent(ev, c)).toMatchObject({ resource: null });
    expect(redactEvent(ev, b)).toMatchObject({ resource: 'grain' });
  });
});

describe('UI helpers on GameView', () => {
  it('setup: settlement spots, then roads touching the last settlement only', () => {
    let s = newGame(3);
    const p = cur(s);
    const other = s.players[1].id;
    let v = playerView(s, p);
    expect(legalSettlementVertices(v, p)).toHaveLength(s.board.vertices.length);
    expect(legalSettlementVertices(v, other)).toEqual([]);
    expect(legalRoadEdges(v, p)).toEqual([]);
    s = act(s, p, { type: 'placeSettlement', vertex: 12 }).state;
    v = playerView(s, p);
    expect(legalSettlementVertices(v, p)).toEqual([]);
    expect(legalRoadEdges(v, p).sort()).toEqual([...s.board.vertices[12].edges].sort());
    // identical answers on GameState
    expect(legalRoadEdges(s, p).sort()).toEqual(legalRoadEdges(v, p).sort());
  });

  it('main phase: roads/settlements/cities and whatCanIDo match the engine', () => {
    const s = rollTo(blankGame(3), 2, 3).state;
    const a = cur(s);
    const vtx = s.board.vertices.find((x) => x.neighbors.length === 3)!.id;
    putSettlement(s, a, vtx);
    let v = playerView(s, a);
    expect(legalCityVertices(v, a)).toEqual([vtx]);
    expect(legalRoadEdges(v, a).sort()).toEqual([...s.board.vertices[vtx].edges].sort());
    expect(legalSettlementVertices(v, a)).toEqual([]);
    let w = whatCanIDo(v, a);
    expect(w).toEqual({
      canRoll: false,
      canEndTurn: true,
      canBuildRoad: false,
      canBuildSettlement: false,
      canBuildCity: false,
      canBuyDevCard: false,
      canBankTrade: false,
      canOfferTrade: false,
      canRequestSpecialBuild: false,
      canVoteRoll: false,
    });
    give(s, a, COSTS.road);
    give(s, a, COSTS.city);
    give(s, a, { brick: 4 });
    v = playerView(s, a);
    w = whatCanIDo(v, a);
    expect(w.canBuildRoad && w.canBuildCity && w.canBankTrade && w.canOfferTrade).toBe(true);
    expect(w.canBuyDevCard).toBe(false);
    // others: nothing but (extended-only) special build
    expect(Object.values(whatCanIDo(playerView(s, s.players[1].id), s.players[1].id)).some(Boolean)).toBe(false);
    // preRoll
    const pre = blankGame(3);
    expect(whatCanIDo(playerView(pre, cur(pre)), cur(pre)).canRoll).toBe(true);
    expect(whatCanIDo(playerView(pre, cur(pre)), cur(pre)).canEndTurn).toBe(false);
  });

  it('robber helpers respect friendly robber and whose move it is', () => {
    const s = blankGame(3, { friendlyRobber: true });
    const [a, b] = s.players.map((p) => p.id);
    const tile = s.board.tiles.find((t) => t.id !== s.robber)!;
    putSettlement(s, b, tile.vertices[0]);
    setHand(s, b, { ore: 1 });
    forceRoll(s, 3, 4);
    const st = act(s, a, { type: 'rollDice' }).state;
    const va = playerView(st, a);
    expect(legalRobberTiles(va, a)).not.toContain(tile.id);
    expect(legalRobberTiles(va, a)).not.toContain(st.robber);
    expect(legalRobberTiles(va, b)).toEqual([]);
    expect(robberCandidates(va, a, tile.id)).toEqual([]); // b has 1 public VP
    const off = structuredClone(st);
    off.settings.friendlyRobber = false;
    expect(robberCandidates(playerView(off, a), a, tile.id)).toEqual([b]);
    expect(publicVictoryPoints(va, b)).toBe(1);
  });

  it('tradeRatios and canPlayDevCard work from a view (only for me)', () => {
    const s = rollTo(blankGame(3), 2, 3).state;
    const a = cur(s);
    const port = s.board.ports.find((p) => p.kind === 'wool')!;
    putSettlement(s, a, port.vertices[0]);
    giveDev(s, a, 'monopoly');
    giveDev(s, a, 'knight', true);
    const v = playerView(s, a);
    expect(tradeRatios(v, a).wool).toBe(2);
    expect(canPlayDevCard(v, a, 'monopoly')).toBe(true);
    expect(canPlayDevCard(v, a, 'knight')).toBe(false); // bought this turn
    expect(canPlayDevCard(playerView(s, s.players[1].id), a, 'monopoly')).toBe(false); // hand unknown
  });

  it('count helpers', () => {
    expect(emptyCounts()).toEqual({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 });
    expect(totalCards(COSTS.settlement)).toBe(4);
    expect(totalCards(COSTS.city)).toBe(5);
    expect(canAfford(counts({ grain: 2, ore: 3 }), COSTS.city)).toBe(true);
    expect(canAfford(counts({ grain: 2, ore: 2 }), COSTS.city)).toBe(false);
    expect(COSTS.road).toEqual(counts({ brick: 1, lumber: 1 }));
    expect(COSTS.devCard).toEqual(counts({ wool: 1, grain: 1, ore: 1 }));
  });
});
