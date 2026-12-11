// Adversarial audit: regressions for bugs found by reading the engine against replica/rules.md.
import { describe, expect, it } from 'vitest';
import { counts, type GameState } from '../src/index';
import { act, blankGame, giveDev, rejects, setHand } from './helpers';

function rushGame(n = 3, extra = {}): GameState {
  const s = blankGame(n, { mode: 'rush', friendlyRobber: false, ...extra });
  expect(s.phase).toBe('rush');
  return s;
}

describe('audit: rush robber-mover lock (§9 "locked out of every other action")', () => {
  it('the robber mover cannot cancel their own trade offer until the robber move is done', () => {
    let s = rushGame(3);
    const [a, b] = s.players.map((p) => p.id);
    setHand(s, a, { brick: 1 });
    setHand(s, b, { ore: 1 });
    s = act(s, a, { type: 'offerTrade', give: counts({ brick: 1 }), get: counts({ ore: 1 }) }).state;
    const id = s.trades[0].id;
    giveDev(s, a, 'knight');
    s = act(s, a, { type: 'playKnight' }).state;
    expect(s.rush!.robber!.player).toBe(a);
    rejects(s, a, { type: 'cancelTrade', offerId: id });
    // Once the robber is resolved the cancel goes through.
    const tile = s.board.tiles.find((t) => t.id !== s.robber)!.id;
    s = act(s, a, { type: 'moveRobber', tile }).state;
    expect(s.rush!.robber).toBeNull();
    expect(act(s, a, { type: 'cancelTrade', offerId: id }).state.trades).toEqual([]);
  });
});
