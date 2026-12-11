import { seedFrom, type Rng } from '../src/rng';
import { describe, expect, it } from 'vitest';
import { balancedWeights, fullDiceDeck, newBalancedDice, rollBalanced, rollRandom } from '../src/index';
import type { BalancedDiceState } from '../src/index';
import { act, blankGame, cur } from './helpers';

const IDEAL = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1].map((x) => x / 36);
const IDS = ['a', 'b', 'c', 'd'];

function sums(mode: 'balanced' | 'random', n: number, seed: number): number[] {
  const rng = { rng: seedFrom(seed) };
  const bs = newBalancedDice();
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const d = mode === 'balanced' ? rollBalanced(rng, bs, IDS[i % 4], 4) : rollRandom(rng);
    expect(d[0]).toBeGreaterThanOrEqual(1);
    expect(d[1]).toBeLessThanOrEqual(6);
    out.push(d[0] + d[1]);
  }
  return out;
}

function withDeck(deck: [number, number][], extra: Partial<BalancedDiceState> = {}): BalancedDiceState {
  return { ...newBalancedDice(), deck, ...extra };
}

describe('balanced dice: deck', () => {
  it('starts with the 36 ordered pairs', () => {
    const d = fullDiceDeck();
    expect(d).toHaveLength(36);
    expect(new Set(d.map((p) => p.join())).size).toBe(36);
  });

  it('refills to 36 before a draw when fewer than 13 cards remain; otherwise draws from what is left', () => {
    const rng = { rng: seedFrom(1) };
    const twelve = withDeck(fullDiceDeck().slice(0, 12));
    rollBalanced(rng, twelve, 'a', 4);
    expect(twelve.deck).toHaveLength(35);
    const thirteen = withDeck(fullDiceDeck().slice(0, 13));
    const before = thirteen.deck.map((p) => p.join());
    const d = rollBalanced(rng, thirteen, 'a', 4);
    expect(thirteen.deck).toHaveLength(12);
    expect(before).toContain(d.join());
  });

  it('a drawn pair is removed from the deck', () => {
    const rng = { rng: seedFrom(9) };
    const bs = newBalancedDice();
    const seen: string[] = [];
    for (let i = 0; i < 24; i++) seen.push(rollBalanced(rng, bs, IDS[i % 4], 4).join());
    expect(new Set(seen).size).toBe(24); // 24 distinct cards before the first refill
  });
});

describe('balanced dice: weights', () => {
  it('base weight = remaining pairs / remaining cards', () => {
    const { base } = balancedWeights(newBalancedDice(), 'a', 1);
    base.forEach((w, s) => expect(w).toBeCloseTo(IDEAL[s], 10));
  });

  it('recent penalty: ×(1 − 0.34·k); a sum seen 3× in the last 5 has weight 0', () => {
    const bs = withDeck(fullDiceDeck(), { recent: [6, 6, 6, 2, 3] });
    const { base, weights } = balancedWeights(bs, 'a', 1);
    expect(weights[6]).toBe(0);
    expect(weights[2]).toBeCloseTo(base[2] * 0.66, 10);
    expect(weights[8]).toBeCloseTo(base[8], 10);
    const two = balancedWeights(withDeck(fullDiceDeck(), { recent: [8, 4, 8] }), 'a', 1);
    expect(two.weights[8]).toBeCloseTo(two.base[8] * 0.32, 10);
  });

  it('keeps only the last 5 sums', () => {
    const rng = { rng: seedFrom(3) };
    const bs = newBalancedDice();
    for (let i = 0; i < 9; i++) rollBalanced(rng, bs, 'a', 2);
    expect(bs.recent).toHaveLength(5);
  });

  it('falls back to base weights when every weight is 0', () => {
    const bs = withDeck(Array.from({ length: 13 }, () => [3, 3] as [number, number]), { recent: [6, 6, 6] });
    expect(balancedWeights(bs, 'a', 1).weights.every((w) => w === 0)).toBe(true);
    expect(rollBalanced({ rng: seedFrom(5) }, bs, 'a', 1)).toEqual([3, 3]);
  });

  it('seven balancing: imbalance from each roller’s share of 7s', () => {
    // fewer total 7s than players → neutral
    const early = withDeck(fullDiceDeck(), { sevens: { a: 1 }, totalSevens: 1, rollers: ['a', 'b'] });
    expect(balancedWeights(early, 'a', 2).sevenFactor).toBe(1);
    const bs = withDeck(fullDiceDeck(), { sevens: { a: 5 }, totalSevens: 5, rollers: ['a', 'b'] });
    const forA = balancedWeights(bs, 'a', 2);
    const forB = balancedWeights(bs, 'b', 2);
    expect(forA.sevenFactor).toBe(0); // 1 + (0.5 − 1)/0.5
    expect(forA.weights[7]).toBe(0);
    expect(forB.sevenFactor).toBe(2); // 1 + (0.5 − 0)/0.5
    expect(forB.weights[7]).toBeCloseTo(2 * forB.base[7], 10);
    // ideal counts distinct rollers including the current one
    const three = withDeck(fullDiceDeck(), { sevens: { a: 2, b: 1 }, totalSevens: 3, rollers: ['a', 'b'] });
    // roller c new: ideal 1/3, actual 0 → 2
    expect(balancedWeights(three, 'c', 3).sevenFactor).toBe(2);
    // roller a: ideal 1/2 (a,b), actual 2/3 → 1 + (0.5 − 0.667)/0.5 = 0.667
    expect(balancedWeights(three, 'a', 3).sevenFactor).toBeCloseTo(2 / 3, 10);
  });

  it('seven streak: −0.4·count for its owner, +0.4·count for others; clamped to [0, 2]', () => {
    const bs = withDeck(fullDiceDeck(), { sevenStreak: { player: 'a', count: 2 }, sevens: { a: 2 }, totalSevens: 2, rollers: ['a'] });
    expect(balancedWeights(bs, 'a', 4).sevenFactor).toBeCloseTo(0.2, 10);
    expect(balancedWeights(bs, 'b', 4).sevenFactor).toBeCloseTo(1.8, 10);
    const big = withDeck(fullDiceDeck(), { sevenStreak: { player: 'a', count: 5 } });
    expect(balancedWeights(big, 'a', 4).sevenFactor).toBe(0);
    expect(balancedWeights(big, 'b', 4).sevenFactor).toBe(2);
  });

  it('no seven balancing with fewer than 2 players', () => {
    const bs = withDeck(fullDiceDeck(), { sevens: { a: 5 }, totalSevens: 5, rollers: ['a'] });
    expect(balancedWeights(bs, 'a', 1).sevenFactor).toBe(1);
  });

  it('tracks 7s per roller, total, rollers and the streak (other sums do not break it)', () => {
    const rng = { rng: seedFrom(1) };
    const seven = () => withDeck(Array.from({ length: 13 }, () => [3, 4] as [number, number]));
    let bs = seven();
    rollBalanced(rng, bs, 'a', 4);
    expect(bs).toMatchObject({ sevens: { a: 1 }, totalSevens: 1, rollers: ['a'], sevenStreak: { player: 'a', count: 1 } });
    const keep = { sevens: bs.sevens, totalSevens: bs.totalSevens, rollers: bs.rollers, sevenStreak: bs.sevenStreak };
    bs = { ...withDeck(Array.from({ length: 13 }, () => [2, 2] as [number, number])), ...keep, sevens: { ...keep.sevens }, rollers: [...keep.rollers] };
    rollBalanced(rng, bs, 'b', 4); // a 4 by b: streak untouched
    expect(bs.sevenStreak).toEqual({ player: 'a', count: 1 });
    expect(bs.rollers).toEqual(['a', 'b']);
    bs.deck = seven().deck;
    rollBalanced(rng, bs, 'a', 4);
    expect(bs.sevenStreak).toEqual({ player: 'a', count: 2 });
    bs.deck = seven().deck;
    rollBalanced(rng, bs, 'b', 4);
    expect(bs.sevenStreak).toEqual({ player: 'b', count: 1 });
    expect(bs.sevens).toEqual({ a: 2, b: 1 });
    expect(bs.totalSevens).toBe(3);
  });
});

describe('balanced dice: statistics', () => {
  const N = 36_000;
  const bal = sums('balanced', N, 12345);
  const rnd = sums('random', N, 12345);

  it('distribution over 36k rolls stays close to the ideal 2d6 distribution', () => {
    const freq = new Array(13).fill(0);
    for (const s of bal) freq[s]++;
    let tv = 0;
    for (let s = 2; s <= 12; s++) {
      expect(Math.abs(freq[s] / N - IDEAL[s])).toBeLessThan(0.012);
      tv += Math.abs(freq[s] / N - IDEAL[s]);
    }
    expect(tv / 2).toBeLessThan(0.03);
  });

  it('has far fewer streaks than random dice', () => {
    const repeats = (xs: number[]) => xs.filter((x, i) => i > 0 && xs[i - 1] === x).length;
    const triples = (xs: number[]) => {
      let n = 0;
      for (let i = 4; i < xs.length; i++) {
        const c = new Map<number, number>();
        for (const x of xs.slice(i - 4, i + 1)) c.set(x, (c.get(x) ?? 0) + 1);
        if ([...c.values()].some((v) => v >= 3)) n++;
      }
      return n;
    };
    expect(repeats(bal)).toBeLessThan(repeats(rnd) * 0.75);
    expect(triples(bal)).toBeLessThan(triples(rnd) * 0.5);
  });

  it('shifts 7s away from a player who has rolled too many', () => {
    // a has rolled all 6 sevens so far; compare P(7) for a vs b on the next roll.
    let a7 = 0;
    let b7 = 0;
    const T = 4000;
    for (let i = 0; i < T; i++) {
      const base = (): BalancedDiceState =>
        withDeck(fullDiceDeck(), { sevens: { a: 4, b: 1 }, totalSevens: 5, rollers: ['a', 'b', 'c', 'd'] });
      if (rollBalanced({ rng: seedFrom(i * 7 + 1) }, base(), 'a', 4).reduce((x, y) => x + y) === 7) a7++;
      if (rollBalanced({ rng: seedFrom(i * 7 + 1) }, base(), 'b', 4).reduce((x, y) => x + y) === 7) b7++;
    }
    expect(a7).toBe(0); // factor clamps to 0: 1 + (0.25 − 0.8)/0.25 < 0
    expect(b7 / T).toBeGreaterThan(1 / 6); // b is under-served: factor 1 + (0.25 − 0.2)/0.25 = 1.2
  });

  it('evens out 7s between players over a game compared to random dice', () => {
    const spread = (mode: 'balanced' | 'random') => {
      let total = 0;
      for (let g = 0; g < 200; g++) {
        const rng = { rng: seedFrom(g + 1) };
        const bs = newBalancedDice();
        const c: Record<string, number> = { a: 0, b: 0, c: 0, d: 0 };
        for (let i = 0; i < 120; i++) {
          const who = IDS[i % 4];
          const d = mode === 'balanced' ? rollBalanced(rng, bs, who, 4) : rollRandom(rng);
          if (d[0] + d[1] === 7) c[who]++;
        }
        const v = Object.values(c);
        total += Math.max(...v) - Math.min(...v);
      }
      return total / 200;
    };
    expect(spread('balanced')).toBeLessThan(spread('random') * 0.8);
  });
});

describe('dice in the engine', () => {
  it('records diceHistory and is reproducible from the seed', () => {
    const run = (seed: number) => {
      let s = blankGame(3, { dice: 'balanced' }, seed);
      const out: number[] = [];
      for (let i = 0; i < 10; i++) {
        const r = act(s, cur(s), { type: 'rollDice' });
        s = r.state;
        out.push(s.dice![0] + s.dice![1]);
        if (s.phase !== 'main') return out; // stop at the first 7 for simplicity
        s = act(s, cur(s), { type: 'endTurn' }).state;
      }
      expect(s.diceHistory).toEqual(out);
      return out;
    };
    expect(run(42)).toEqual(run(42));
    const rnd = blankGame(3, { dice: 'random' });
    expect(rnd.diceState).toEqual({ mode: 'random', balanced: null });
  });
});
