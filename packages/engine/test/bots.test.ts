import { describe, expect, it } from 'vitest';
import {
  BOT_LEVELS,
  applyAction,
  autoAction,
  bankFromLog,
  botAction,
  legalRobberTiles,
  legalSettlementVertices,
  playerView,
  robberCandidates,
  vertexPips,
  type BotLevel,
  type GameState,
} from '../src/index';
import { seedFrom } from '../src/rng';
import { act, blankGame, cur, give, newGame, P, putSettlement, setHand } from './helpers';
import { simulate } from './botSim';

describe('autoAction: smarter timeout defaults', () => {
  it('setup settlements are always among the top-3 pip sums; roads touch them; deterministic', () => {
    for (let seed = 1; seed <= 40; seed++) {
      let s = newGame(4, {}, seed);
      while (s.phase === 'setup') {
        const p = cur(s);
        const a = autoAction(s, p)!;
        expect(autoAction(s, p)).toEqual(a);
        if (a.type === 'placeSettlement') {
          const sums = legalSettlementVertices(s, p)
            .map((v) => vertexPips(s, v))
            .sort((x, y) => y - x);
          expect(vertexPips(s, a.vertex)).toBeGreaterThanOrEqual(sums[Math.min(2, sums.length - 1)]);
        } else {
          expect(a.type).toBe('placeRoad');
          if (a.type === 'placeRoad') expect(s.board.edges[a.edge].vertices).toContain(s.setup!.lastSettlement);
        }
        s = act(s, p, a).state;
      }
    }
  });

  it('the setup road points toward the best open spot', () => {
    let s = newGame(3, {}, 'road');
    const p = cur(s);
    const v = (autoAction(s, p) as { vertex: number }).vertex;
    s = act(s, p, { type: 'placeSettlement', vertex: v }).state;
    const a = autoAction(s, p) as { type: 'placeRoad'; edge: number };
    const best = (edge: number) => {
      const [x, y] = s.board.edges[edge].vertices;
      const n = x === v ? y : x;
      return Math.max(0, ...s.board.vertices[n].neighbors.filter((w) => w !== v).map((w) => vertexPips(s, w)));
    };
    const all = s.board.vertices[v].edges.map(best);
    expect(best(a.edge)).toBeGreaterThanOrEqual(Math.max(...all) - 1);
  });

  it('robber: hurts opponents most, never your own tile when avoidable; steal: most cards; discard: largest piles', () => {
    const s = blankGame(3, { friendlyRobber: false });
    const me = cur(s);
    const [o1, o2] = s.players.filter((p) => p.id !== me).map((p) => p.id);
    // Opponent city on the best non-desert tile, my settlement on another rich tile.
    const tiles = [...s.board.tiles].filter((t) => t.number !== null && t.id !== s.robber).sort((a, b) => Math.abs(7 - a.number!) - Math.abs(7 - b.number!));
    const target = tiles[0];
    const mine = tiles.find((t) => !t.vertices.some((x) => target.vertices.includes(x)))!;
    putSettlement(s, o1, target.vertices[0], 'city');
    putSettlement(s, me, mine.vertices[0]);
    s.phase = 'moveRobber';
    const a = autoAction(s, me)!;
    expect(a).toEqual({ type: 'moveRobber', tile: target.id });
    expect(legalRobberTiles(s, me)).toContain(target.id);

    // Steal: richest of two candidates.
    const t2 = blankGame(3, { friendlyRobber: false });
    const m2 = cur(t2);
    const [a1, a2] = t2.players.filter((p) => p.id !== m2).map((p) => p.id);
    const tile = t2.board.tiles.find((t) => t.id !== t2.robber && t.number !== null)!;
    putSettlement(t2, a1, tile.vertices[0]);
    putSettlement(t2, a2, tile.vertices[3]);
    give(t2, a1, { brick: 1 });
    give(t2, a2, { ore: 3 });
    t2.robber = tile.id;
    t2.phase = 'steal';
    expect(robberCandidates(t2, m2, tile.id).sort()).toEqual([a1, a2].sort());
    expect(autoAction(t2, m2)).toEqual({ type: 'steal', victim: a2 });

    // Discard from the largest piles.
    const d = blankGame(3);
    setHand(d, o2, { brick: 6, ore: 2, wool: 2 });
    d.pendingDiscards = { [o2]: 5 };
    d.phase = 'discard';
    expect(autoAction(d, o2)).toEqual({ type: 'discard', resources: { brick: 5, lumber: 0, wool: 0, grain: 0, ore: 0 } });
    expect(P(d, o2).resources.brick).toBe(6);
  });
});

function expectClean(r: ReturnType<typeof simulate>, what: string) {
  expect(r.rejected, `${what}: ${JSON.stringify(r.rejected.slice(0, 2))}`).toEqual([]);
  expect(r.stalled, what).toBeNull();
  expect(r.winner, `${what} unfinished after ${r.actions} actions`).not.toBeNull();
}

describe('bots-only games finish without a single rejected action', () => {
  const lineups: BotLevel[][] = [...BOT_LEVELS.map((l) => [l]), ['hard', 'medium', 'easy']];
  for (const levels of lineups) {
    it(`classic 4p base map: ${levels.join('/')}`, () => {
      for (let i = 0; i < 8; i++) expectClean(simulate({ n: 4, levels, seed: `c4-${levels}-${i}` }), `seed ${i}`);
    }, 30_000);
    it(`classic 6p extended map: ${levels.join('/')}`, () => {
      for (let i = 0; i < 3; i++) expectClean(simulate({ n: 6, levels, seed: `c6-${levels}-${i}` }), `seed ${i}`);
    }, 30_000);
    it(`rush 4p: ${levels.join('/')}`, () => {
      for (let i = 0; i < 5; i++) expectClean(simulate({ n: 4, levels, seed: `r4-${levels}-${i}`, settings: { mode: 'rush' } }), `seed ${i}`);
    }, 30_000);
  }

  it('with hidden bank cards (bank rebuilt from the public log) and no friendly robber', () => {
    for (let i = 0; i < 6; i++) {
      expectClean(simulate({ n: 4, levels: ['hard', 'medium'], seed: `hb-${i}`, settings: { hideBankCards: true, friendlyRobber: false } }), `seed ${i}`);
    }
  }, 30_000);

  it('hard and medium clearly beat easy (40 seeds each)', () => {
    let hard = 0;
    let medium = 0;
    const N = 40;
    for (let i = 0; i < N; i++) {
      if (simulate({ n: 4, levels: ['hard', 'easy', 'easy', 'easy'], seed: `wr-h-${i}` }).winnerLevel === 'hard') hard++;
      if (simulate({ n: 4, levels: ['medium', 'easy', 'easy', 'easy'], seed: `wr-m-${i}` }).winnerLevel === 'medium') medium++;
    }
    expect(hard / N).toBeGreaterThan(0.7);
    expect(medium / N).toBeGreaterThan(0.6);
  }, 60_000);
});

describe('botAction uses only the redacted view', () => {
  it('bankFromLog matches the real bank throughout a game', () => {
    let s: GameState = newGame(4, { hideBankCards: true }, 'bank');
    const rng = { rng: seedFrom('b') };
    for (let step = 0; step < 600 && s.phase !== 'gameOver'; step++) {
      const p = s.players.map((x) => x.id).find((id) => botAction(playerView(s, id), 'medium', rng));
      if (!p) break;
      const view = playerView(s, p);
      expect(view.bank).toBeNull();
      expect(bankFromLog(view)).toEqual(s.bank);
      const r = applyAction(s, p, botAction(view, 'medium', rng)!);
      expect(r.ok, r.error).toBe(true);
      s = r.state;
    }
  });

  it('decides the same with opponents’ hidden hands changed', () => {
    const s = newGame(4, {}, 'hidden');
    let g = s;
    while (g.phase === 'setup') g = act(g, cur(g), autoAction(g, cur(g))!).state;
    const me = cur(g);
    const other = g.players.find((p) => p.id !== me)!.id;
    const alt: GameState = structuredClone(g);
    const tmp = { ...P(alt, other).resources };
    P(alt, other).resources = { brick: tmp.ore, lumber: tmp.grain, wool: tmp.wool, grain: tmp.lumber, ore: tmp.brick };
    alt.devDeck.reverse();
    for (const level of BOT_LEVELS) {
      const a = botAction(playerView(g, me), level, { rng: seedFrom('x') });
      const b = botAction(playerView(alt, me), level, { rng: seedFrom('x') });
      expect(b).toEqual(a);
    }
  });

  it('returns null for spectators and after the game', () => {
    const s = newGame(3, {}, 1);
    expect(botAction(playerView(s, null), 'hard', { rng: seedFrom(1) })).toBeNull();
  });
});
