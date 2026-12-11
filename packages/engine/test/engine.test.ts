import { seedFrom, type Rng } from '../src/rng';
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  autoAction,
  cloneState,
  generateBoard,
  legalActions,
  pendingActors,
  type GameState,
} from '../src/index';
import { autoSetup, blankGame, checkInvariants, cur, newGame, setHand, rollTo, giveDev } from './helpers';

function sharesMutable(a: unknown, b: unknown, path = ''): string | null {
  if (a === null || typeof a !== 'object') return null;
  if (a === b) return path;
  for (const k of Object.keys(a as object)) {
    const r = sharesMutable((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    if (r) return r;
  }
  return null;
}

describe('engine plumbing', () => {
  it('cloneState is a faithful deep copy (board shared, log entries shared)', () => {
    let s: GameState = autoSetup(newGame(4, { mode: 'rush' }));
    s = structuredClone(s);
    s.trades.push({ id: 't', from: 'p0', give: { brick: 1, lumber: 0, wool: 0, grain: 0, ore: 0 }, get: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 1 }, to: ['p1'], responses: { p1: 'pending' }, counterTo: null, createdAt: 0 });
    s.rush!.robber = { player: 'p1', step: 'steal', candidates: ['p2'] };
    s.rush!.boughtSinceRoll = { p1: ['knight'] };
    s.pendingDiscards = { p2: 3 };
    s.freeRoads = { p3: 1 };
    const c = cloneState(s);
    expect(c).toEqual(s);
    const { board: _b, log: _l, ...rest } = c;
    const { board: _b2, log: _l2, ...rest2 } = s;
    expect(sharesMutable(rest, rest2)).toBeNull();
    expect(c.board).toBe(s.board);
    expect(c.log).not.toBe(s.log);
  });

  it('autoAction is always legal for every pending actor across phases', () => {
    for (const seed of [1, 2, 3]) {
      let s = newGame(4, { friendlyRobber: seed !== 2 }, seed);
      for (let i = 0; i < 400 && s.phase !== 'gameOver'; i++) {
        for (const p of pendingActors(s)) {
          const a = autoAction(s, p);
          expect(a, `${s.phase} ${p}`).not.toBeNull();
          expect(applyAction(s, p, a!).ok).toBe(true);
        }
        // non-pending players get null
        for (const p of s.players.map((x) => x.id).filter((x) => !pendingActors(s).includes(x))) expect(autoAction(s, p)).toBeNull();
        const p = pendingActors(s)[0];
        s = applyAction(s, p, autoAction(s, p)!).state;
        // keep things interesting: give the current player cards now and then
        if (s.phase === 'main' && i % 7 === 0) {
          s = structuredClone(s);
          const me = s.players[s.currentPlayer];
          const want = { ore: 5, grain: 5, wool: 2, brick: 1 } as Record<string, number>;
          for (const r of Object.keys(want)) want[r] = Math.min(want[r], s.bank[r as 'ore'] + me.resources[r as 'ore']);
          setHand(s, me.id, want);
        }
        checkInvariants(s);
      }
    }
  });

  it('every action in legalActions applies successfully (sampled states)', () => {
    let s = rollTo(blankGame(3, { friendlyRobber: false }), 2, 3).state;
    const a = cur(s);
    setHand(s, a, { brick: 4, lumber: 4, wool: 4, grain: 4, ore: 4 });
    giveDev(s, a, 'yearOfPlenty');
    giveDev(s, a, 'monopoly');
    giveDev(s, a, 'knight');
    s.buildings[s.board.vertices.find((v) => v.neighbors.length === 3)!.id] = { owner: a, kind: 'settlement' };
    s.players[0].settlementsLeft--;
    const acts = legalActions(s, a);
    const types = new Set(acts.map((x) => x.type));
    for (const t of ['placeRoad', 'placeCity', 'buyDevCard', 'playKnight', 'playYearOfPlenty', 'playMonopoly', 'bankTrade', 'offerTrade', 'endTurn']) {
      expect(types.has(t as never), t).toBe(true);
    }
    for (const x of acts) expect(applyAction(s, a, x).ok, JSON.stringify(x)).toBe(true);
    for (const p of s.players.slice(1)) expect(legalActions(s, p.id)).toEqual([]);
  });

  it('generateBoard never fails (extended map, many seeds) and is deterministic', () => {
    for (let seed = 0; seed < 3000; seed++) generateBoard({ layout: 'extended', rng: { rng: seedFrom(seed * 2654435761) } });
    // seed 6005 previously exhausted rejection sampling
    expect(() => newGame(6, { map: 'extended' }, 6005)).not.toThrow();
    expect(generateBoard({ layout: 'base', rng: { rng: seedFrom(7) } })).toEqual(generateBoard({ layout: 'base', rng: { rng: seedFrom(7) } }));
  }, 60_000);
});
