import { describe, it, expect } from 'vitest';
import { chachaBlockForTest, nextRandom, seedFrom, type Rng } from '../src/rng';

describe('ChaCha20 RNG', () => {
  it('matches the RFC 8439 §2.3.2 block test vector', () => {
    const key = [0x03020100, 0x07060504, 0x0b0a0908, 0x0f0e0d0c, 0x13121110, 0x17161514, 0x1b1a1918, 0x1f1e1d1c];
    const out = chachaBlockForTest(key, 1, [0x09000000, 0x4a000000, 0x00000000]);
    expect(out.slice(0, 4)).toEqual([0xe4e7f110, 0x15593bd1, 0x1fdd0f50, 0xc47120a3]);
    expect(out[15]).toBe(0x4e3c50a2);
  });
  it('fast path equals the reference core (zero nonce)', () => {
    const key = seedFrom('a'.repeat(64)).slice(0, 8);
    const ref = chachaBlockForTest(key, 0, [0, 0, 0]);
    const r: Rng = { rng: [...key, 0, 0] };
    const v = nextRandom(r);
    expect(v).toBe(((ref[0] >>> 5) * 67108864 + (ref[1] >>> 6)) / 9007199254740992);
  });
  it('is uniform-ish and deterministic', () => {
    const a: Rng = { rng: seedFrom('x') }, b: Rng = { rng: seedFrom('x') };
    const buckets = new Array(10).fill(0);
    for (let i = 0; i < 100000; i++) { const v = nextRandom(a); expect(v).toBe(nextRandom(b)); buckets[Math.floor(v * 10)]++; }
    for (const c of buckets) expect(Math.abs(c - 10000)).toBeLessThan(500);
  });
  it('64-hex seeds are used as the key verbatim', () => {
    expect(seedFrom('00000001'.repeat(8)).slice(0, 8)).toEqual(new Array(8).fill(1));
  });
});
