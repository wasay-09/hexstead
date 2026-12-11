import { describe, expect, it } from 'vitest';
import { counts, tradeRatios, type GameState } from '../src/index';
import { act, blankGame, checkConservation, cur, eventsOf, giveDev, P, putSettlement, rejects, rollTo, setHand } from './helpers';

function mainGame(n = 3): GameState {
  return rollTo(blankGame(n, { friendlyRobber: false }), 1, 1).state;
}

const C = counts;

describe('bank trades', () => {
  it('4:1 by default, batched multiples, cannot get what you give, bank must have it', () => {
    const s = mainGame();
    const [a, b] = s.players.map((p) => p.id);
    setHand(s, a, { brick: 8, wool: 4 });
    expect(tradeRatios(s, a)).toEqual({ brick: 4, lumber: 4, wool: 4, grain: 4, ore: 4 });
    const r = act(s, a, { type: 'bankTrade', give: C({ brick: 4 }), get: C({ ore: 1 }) });
    expect(P(r.state, a).resources).toMatchObject({ brick: 4, ore: 1 });
    expect(eventsOf(r.events, 'bankTraded')[0]).toEqual({ type: 'bankTraded', player: a, give: C({ brick: 4 }), get: C({ ore: 1 }) });
    // batch: 8 brick + 4 wool → 3 cards
    const r2 = act(s, a, { type: 'bankTrade', give: C({ brick: 8, wool: 4 }), get: C({ ore: 2, grain: 1 }) });
    expect(P(r2.state, a).resources).toEqual(C({ ore: 2, grain: 1 }));
    checkConservation(r2.state);
    expect(rejects(s, a, { type: 'bankTrade', give: C({ brick: 3 }), get: C({ ore: 1 }) })).toMatch(/multiples of 4/);
    expect(rejects(s, a, { type: 'bankTrade', give: C({ brick: 4 }), get: C({ ore: 2 }) })).toMatch(/gives 1/);
    expect(rejects(s, a, { type: 'bankTrade', give: C({ brick: 8 }), get: C({ brick: 1, ore: 1 }) })).toMatch(/giving/);
    expect(rejects(s, a, { type: 'bankTrade', give: C({ ore: 4 }), get: C({ brick: 1 }) })).toMatch(/don't have/);
    expect(rejects(s, a, { type: 'bankTrade', give: C({}), get: C({}) })).toBeTruthy();
    expect(rejects(s, a, { type: 'bankTrade', give: { brick: -4 } as never, get: C({ ore: 1 }) })).toBeTruthy();
    setHand(s, b, { ore: 19 });
    expect(rejects(s, a, { type: 'bankTrade', give: C({ brick: 4 }), get: C({ ore: 1 }) })).toMatch(/bank/);
  });

  it('3:1 generic port and 2:1 resource port', () => {
    const s = mainGame();
    const a = cur(s);
    const generic = s.board.ports.find((p) => p.kind === 'generic')!;
    const special = s.board.ports.find((p) => p.kind === 'ore')!;
    putSettlement(s, a, generic.vertices[0]);
    expect(tradeRatios(s, a)).toEqual({ brick: 3, lumber: 3, wool: 3, grain: 3, ore: 3 });
    putSettlement(s, a, special.vertices[1]);
    expect(tradeRatios(s, a)).toEqual({ brick: 3, lumber: 3, wool: 3, grain: 3, ore: 2 });
    setHand(s, a, { ore: 2, wool: 3 });
    const r = act(s, a, { type: 'bankTrade', give: C({ ore: 2, wool: 3 }), get: C({ brick: 2 }) });
    expect(P(r.state, a).resources).toEqual(C({ brick: 2 }));
    // Another player's port doesn't help.
    expect(tradeRatios(s, s.players[1].id).ore).toBe(4);
  });

  it('not before rolling and not by other players', () => {
    const s = blankGame(3);
    const a = cur(s);
    setHand(s, a, { brick: 4 });
    expect(rejects(s, a, { type: 'bankTrade', give: C({ brick: 4 }), get: C({ ore: 1 }) })).toMatch(/can't trade/);
    const m = mainGame();
    const b = m.players[1].id;
    setHand(m, b, { brick: 4 });
    expect(rejects(m, b, { type: 'bankTrade', give: C({ brick: 4 }), get: C({ ore: 1 }) })).toBeTruthy();
  });
});

describe('player trades (classic)', () => {
  function tradeGame() {
    const s = mainGame(3);
    const [a, b, c] = s.players.map((p) => p.id);
    setHand(s, a, { brick: 2, wool: 1 });
    setHand(s, b, { ore: 2 });
    setHand(s, c, { ore: 1, grain: 1 });
    return { s, a, b, c };
  }

  it('offer → accept → confirm swaps cards; offer closes; stats', () => {
    const { s, a, b, c } = tradeGame();
    const r = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 1 }) });
    const offer = r.state.trades[0];
    expect(offer).toMatchObject({ from: a, to: [b, c], counterTo: null, responses: { [b]: 'pending', [c]: 'pending' } });
    expect(eventsOf(r.events, 'tradeOffered')[0].offer).toEqual(offer);
    let st = act(r.state, b, { type: 'respondTrade', offerId: offer.id, response: 'accept' }).state;
    expect(st.trades[0].responses[b]).toBe('accepted');
    expect(rejects(st, a, { type: 'confirmTrade', offerId: offer.id, withPlayer: c })).toMatch(/not accepted/);
    expect(rejects(st, b, { type: 'confirmTrade', offerId: offer.id, withPlayer: b })).toMatch(/Not your offer/);
    const done = act(st, a, { type: 'confirmTrade', offerId: offer.id, withPlayer: b });
    st = done.state;
    expect(P(st, a).resources).toMatchObject({ brick: 1, ore: 1, wool: 1 });
    expect(P(st, b).resources).toMatchObject({ brick: 1, ore: 1 });
    expect(st.trades).toEqual([]);
    expect(eventsOf(done.events, 'tradeCompleted')[0]).toEqual({
      type: 'tradeCompleted',
      offerId: offer.id,
      from: a,
      to: b,
      give: C({ brick: 1 }),
      get: C({ ore: 1 }),
    });
    expect(P(st, a).stats.tradesMade).toBe(1);
    expect(P(st, b).stats.tradesMade).toBe(1);
    checkConservation(st);
  });

  it('validation: same resource both sides, empty side, proposer lacks cards, bad recipients, wrong phase/player', () => {
    const { s, a, b } = tradeGame();
    expect(rejects(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ brick: 1 }) })).toMatch(/itself/);
    expect(rejects(s, a, { type: 'offerTrade', give: C({ brick: 1, ore: 0 }), get: C({ brick: 1, ore: 1 }) })).toMatch(/itself/);
    expect(rejects(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({}) })).toMatch(/non-empty/);
    expect(rejects(s, a, { type: 'offerTrade', give: C({}), get: C({ ore: 1 }) })).toMatch(/non-empty/);
    expect(rejects(s, a, { type: 'offerTrade', give: C({ grain: 1 }), get: C({ ore: 1 }) })).toMatch(/don't have/);
    expect(rejects(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 1 }), to: [a] })).toMatch(/recipients/);
    expect(rejects(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 1 }), to: [] })).toBeTruthy();
    expect(rejects(s, b, { type: 'offerTrade', give: C({ ore: 1 }), get: C({ brick: 1 }) })).toBeTruthy();
    const pre = blankGame(3);
    setHand(pre, cur(pre), { brick: 1 });
    expect(rejects(pre, cur(pre), { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 1 }) })).toBeTruthy();
  });

  it('offer to a subset only lets those players respond', () => {
    const { s, a, b, c } = tradeGame();
    const st = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 1 }), to: [c] }).state;
    expect(st.trades[0].to).toEqual([c]);
    expect(rejects(st, b, { type: 'respondTrade', offerId: st.trades[0].id, response: 'accept' })).toMatch(/not made to you/);
  });

  it('acceptor must hold the cards; insufficient resources at confirm time are rejected', () => {
    const { s, a, b, c } = tradeGame();
    let st = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 2 }) }).state;
    const id = st.trades[0].id;
    expect(rejects(st, c, { type: 'respondTrade', offerId: id, response: 'accept' })).toMatch(/don't have/);
    st = act(st, b, { type: 'respondTrade', offerId: id, response: 'accept' }).state;
    // a plays monopoly on ore: b no longer holds 2 ore.
    giveDev(st, a, 'monopoly');
    st = act(st, a, { type: 'playMonopoly', resource: 'ore' }).state;
    expect(rejects(st, a, { type: 'confirmTrade', offerId: id, withPlayer: b })).toMatch(/doesn't have/);
    // and the proposer must still hold `give` at confirm time
    const { s: s2, a: a2, b: b2 } = tradeGame();
    let t2 = act(s2, a2, { type: 'offerTrade', give: C({ wool: 1 }), get: C({ ore: 1 }) }).state;
    t2 = act(t2, b2, { type: 'respondTrade', offerId: t2.trades[0].id, response: 'accept' }).state;
    setHand(t2, a2, { brick: 2 });
    expect(rejects(t2, a2, { type: 'confirmTrade', offerId: t2.trades[0].id, withPlayer: b2 })).toMatch(/You don't have/);
  });

  it('counter-offer: only to the current player; accepting it completes the trade; original stays open', () => {
    const { s, a, b, c } = tradeGame();
    let st = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 2 }) }).state;
    const orig = st.trades[0].id;
    // b counters: gives 1 ore, wants 1 brick
    const rc = act(st, b, { type: 'offerTrade', give: C({ ore: 1 }), get: C({ brick: 1 }), counterTo: orig });
    st = rc.state;
    const counter = st.trades.find((t) => t.counterTo === orig)!;
    expect(counter).toMatchObject({ from: b, to: [a], counterTo: orig });
    expect(rejects(st, c, { type: 'respondTrade', offerId: counter.id, response: 'accept' })).toMatch(/not made to you/);
    // counter must answer the current player's own offer, by a recipient
    expect(rejects(st, c, { type: 'offerTrade', give: C({ ore: 1 }), get: C({ brick: 1 }), counterTo: counter.id })).toBeTruthy();
    expect(rejects(st, b, { type: 'offerTrade', give: C({ ore: 1 }), get: C({ brick: 1 }), counterTo: 'nope' })).toBeTruthy();
    const done = act(st, a, { type: 'respondTrade', offerId: counter.id, response: 'accept' });
    expect(eventsOf(done.events, 'tradeCompleted')[0]).toMatchObject({ from: b, to: a, give: C({ ore: 1 }), get: C({ brick: 1 }) });
    expect(P(done.state, a).resources).toMatchObject({ brick: 1, ore: 1 });
    expect(P(done.state, b).resources).toMatchObject({ brick: 1, ore: 1 });
    expect(done.state.trades.map((t) => t.id)).toEqual([orig]);
    checkConservation(done.state);
  });

  it('cancelling the original offer also closes counter-offers to it', () => {
    const { s, a, b } = tradeGame();
    let st = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 2 }) }).state;
    const orig = st.trades[0].id;
    st = act(st, b, { type: 'offerTrade', give: C({ ore: 1 }), get: C({ brick: 1 }), counterTo: orig }).state;
    expect(st.trades).toHaveLength(2);
    const r = act(st, a, { type: 'cancelTrade', offerId: orig });
    expect(r.state.trades).toHaveLength(0);
    expect(eventsOf(r.events, 'tradeCancelled')).toHaveLength(2);
  });

  it('counter-offer declined by the current player closes it', () => {
    const { s, a, b } = tradeGame();
    let st = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 2 }) }).state;
    st = act(st, b, { type: 'offerTrade', give: C({ ore: 1 }), get: C({ brick: 1 }), counterTo: st.trades[0].id }).state;
    const r = act(st, a, { type: 'respondTrade', offerId: st.trades[1].id, response: 'decline' });
    expect(r.state.trades).toHaveLength(1);
    expect(eventsOf(r.events, 'tradeCancelled')[0]).toMatchObject({ reason: 'declined' });
  });

  it('declines from everyone close the offer; cancel only by the proposer; endTurn clears offers', () => {
    const { s, a, b, c } = tradeGame();
    let st = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 1 }) }).state;
    const id = st.trades[0].id;
    st = act(st, b, { type: 'respondTrade', offerId: id, response: 'decline' }).state;
    expect(st.trades).toHaveLength(1);
    const closed = act(st, c, { type: 'respondTrade', offerId: id, response: 'decline' });
    expect(closed.state.trades).toHaveLength(0);
    st = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 1 }) }).state;
    expect(rejects(st, b, { type: 'cancelTrade', offerId: st.trades[0].id })).toMatch(/Not your offer/);
    const cancelled = act(st, a, { type: 'cancelTrade', offerId: st.trades[0].id });
    expect(cancelled.state.trades).toEqual([]);
    expect(eventsOf(cancelled.events, 'tradeCancelled')[0]).toMatchObject({ reason: 'cancelled' });
    st = act(st, a, { type: 'offerTrade', give: C({ wool: 1 }), get: C({ grain: 1 }) }).state;
    const ended = act(st, a, { type: 'endTurn' });
    expect(ended.state.trades).toEqual([]);
    expect(eventsOf(ended.events, 'tradeCancelled')).toHaveLength(2);
  });

  it('a completed trade leaves other offers open; trades are blocked while the robber is pending', () => {
    const { s, a, b, c } = tradeGame();
    let st = act(s, a, { type: 'offerTrade', give: C({ brick: 1 }), get: C({ ore: 1 }) }).state;
    st = act(st, a, { type: 'offerTrade', give: C({ wool: 1 }), get: C({ grain: 1 }) }).state;
    st = act(st, b, { type: 'respondTrade', offerId: st.trades[0].id, response: 'accept' }).state;
    st = act(st, a, { type: 'confirmTrade', offerId: st.trades[0].id, withPlayer: b }).state;
    expect(st.trades).toHaveLength(1);
    giveDev(st, a, 'knight');
    st = act(st, a, { type: 'playKnight' }).state;
    expect(st.phase).toBe('moveRobber');
    expect(rejects(st, c, { type: 'respondTrade', offerId: st.trades[0].id, response: 'accept' })).toMatch(/can't trade/);
  });
});
