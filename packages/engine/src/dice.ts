// Dice: random (two independent d6) and balanced (rules.md §6).
import type { BalancedDiceState, PlayerId } from './types';
import { nextRandom, randInt, type Rng } from './rng';

export const DECK_REFILL_BELOW = 13;
export const RECENT_WINDOW = 5;
export const RECENT_PENALTY = 0.34;
export const STREAK_FACTOR = 0.4;

export function fullDiceDeck(): [number, number][] {
  const deck: [number, number][] = [];
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) deck.push([a, b]);
  return deck;
}

export function newBalancedDice(): BalancedDiceState {
  return { deck: fullDiceDeck(), recent: [], sevens: {}, totalSevens: 0, rollers: [], sevenStreak: null };
}

export function rollRandom(rng: Rng): [number, number] {
  return [randInt(rng, 6) + 1, randInt(rng, 6) + 1];
}

/**
 * Weights per sum (index = sum, 0..12; indexes 0/1 always 0) for the next balanced
 * draw by `roller`, with `numPlayers` in the game. Does not refill the deck: call
 * on a state whose deck already has ≥ 13 cards (rollBalanced does that first).
 */
export function balancedWeights(
  bs: BalancedDiceState,
  roller: PlayerId,
  numPlayers: number,
): { base: number[]; weights: number[]; sevenFactor: number } {
  const remaining = bs.deck.length;
  const pairs = new Array<number>(13).fill(0);
  for (const [a, b] of bs.deck) pairs[a + b]++;
  const base = pairs.map((n) => (remaining > 0 ? n / remaining : 0));

  const weights = base.map((w, s) => {
    const seen = bs.recent.filter((x) => x === s).length;
    return w * Math.max(0, 1 - RECENT_PENALTY * seen);
  });

  let sevenFactor = 1;
  if (numPlayers >= 2) {
    const rollers = new Set(bs.rollers);
    rollers.add(roller);
    const ideal = 1 / rollers.size;
    let imbalance = 1;
    if (bs.totalSevens >= numPlayers) {
      const actual = (bs.sevens[roller] ?? 0) / bs.totalSevens;
      imbalance = 1 + (ideal - actual) / ideal;
    }
    let streak = 0;
    if (bs.sevenStreak) {
      streak = (bs.sevenStreak.player === roller ? -STREAK_FACTOR : STREAK_FACTOR) * bs.sevenStreak.count;
    }
    sevenFactor = Math.min(2, Math.max(0, imbalance + streak));
    weights[7] *= sevenFactor;
  }
  return { base, weights, sevenFactor };
}

/** Draw from the balanced deck. Mutates `bs` and advances `rng`. */
export function rollBalanced(rng: Rng, bs: BalancedDiceState, roller: PlayerId, numPlayers: number): [number, number] {
  if (bs.deck.length < DECK_REFILL_BELOW) bs.deck = fullDiceDeck();
  const { base, weights } = balancedWeights(bs, roller, numPlayers);
  let w = weights;
  let total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) {
    w = base;
    total = w.reduce((a, b) => a + b, 0);
  }
  let x = nextRandom(rng) * total;
  let sum = 7;
  for (let s = 2; s <= 12; s++) {
    if (w[s] <= 0) continue;
    sum = s;
    if (x < w[s]) break;
    x -= w[s];
  }
  const idx: number[] = [];
  bs.deck.forEach(([a, b], i) => {
    if (a + b === sum) idx.push(i);
  });
  const pick = idx[randInt(rng, idx.length)];
  const [pair] = bs.deck.splice(pick, 1);

  bs.recent.push(sum);
  while (bs.recent.length > RECENT_WINDOW) bs.recent.shift();
  if (!bs.rollers.includes(roller)) bs.rollers.push(roller);
  if (sum === 7) {
    bs.sevens[roller] = (bs.sevens[roller] ?? 0) + 1;
    bs.totalSevens++;
    bs.sevenStreak =
      bs.sevenStreak && bs.sevenStreak.player === roller
        ? { player: roller, count: bs.sevenStreak.count + 1 }
        : { player: roller, count: 1 };
  }
  return [pair[0], pair[1]];
}
