// Seeded, serialisable, cryptographically strong PRNG: ChaCha20 in counter mode.
//
// Why not a small fast PRNG: dice results are public, and a 32-bit (or any
// linear) generator lets a client recover the state from a handful of rolls and
// predict every future roll, steal and the dev-card deck order. ChaCha20 with a
// 256-bit key makes that infeasible. The server must seed with 256 bits of
// entropy (see `seedFrom`: pass a 64-hex-char string).
//
// State layout (JSON-friendly): [k0..k7, counter, index] — key, block counter, draw index in block.

export type RngState = number[];
export interface Rng {
  rng: RngState;
}

const C0 = 0x61707865,
  C1 = 0x3320646e,
  C2 = 0x79622d32,
  C3 = 0x6b206574;
const out = new Uint32Array(16);
// one-block cache: consecutive draws from the same (key, counter) reuse it
const cacheKey = new Float64Array(9).fill(-1);

function computeBlock(key: RngState, counter: number): void {
  const j0 = C0, j1 = C1, j2 = C2, j3 = C3;
  const j4 = key[0] >>> 0, j5 = key[1] >>> 0, j6 = key[2] >>> 0, j7 = key[3] >>> 0;
  const j8 = key[4] >>> 0, j9 = key[5] >>> 0, j10 = key[6] >>> 0, j11 = key[7] >>> 0;
  const j12 = counter >>> 0, j13 = Math.floor(counter / 4294967296) >>> 0, j14 = 0, j15 = 0;
  let x0 = j0, x1 = j1, x2 = j2, x3 = j3, x4 = j4, x5 = j5, x6 = j6, x7 = j7;
  let x8 = j8, x9 = j9, x10 = j10, x11 = j11, x12 = j12, x13 = j13, x14 = j14, x15 = j15;
  let t: number;
  for (let i = 0; i < 10; i++) {
    // column rounds
    x0 = (x0 + x4) | 0; t = x12 ^ x0; x12 = (t << 16) | (t >>> 16);
    x8 = (x8 + x12) | 0; t = x4 ^ x8; x4 = (t << 12) | (t >>> 20);
    x0 = (x0 + x4) | 0; t = x12 ^ x0; x12 = (t << 8) | (t >>> 24);
    x8 = (x8 + x12) | 0; t = x4 ^ x8; x4 = (t << 7) | (t >>> 25);
    x1 = (x1 + x5) | 0; t = x13 ^ x1; x13 = (t << 16) | (t >>> 16);
    x9 = (x9 + x13) | 0; t = x5 ^ x9; x5 = (t << 12) | (t >>> 20);
    x1 = (x1 + x5) | 0; t = x13 ^ x1; x13 = (t << 8) | (t >>> 24);
    x9 = (x9 + x13) | 0; t = x5 ^ x9; x5 = (t << 7) | (t >>> 25);
    x2 = (x2 + x6) | 0; t = x14 ^ x2; x14 = (t << 16) | (t >>> 16);
    x10 = (x10 + x14) | 0; t = x6 ^ x10; x6 = (t << 12) | (t >>> 20);
    x2 = (x2 + x6) | 0; t = x14 ^ x2; x14 = (t << 8) | (t >>> 24);
    x10 = (x10 + x14) | 0; t = x6 ^ x10; x6 = (t << 7) | (t >>> 25);
    x3 = (x3 + x7) | 0; t = x15 ^ x3; x15 = (t << 16) | (t >>> 16);
    x11 = (x11 + x15) | 0; t = x7 ^ x11; x7 = (t << 12) | (t >>> 20);
    x3 = (x3 + x7) | 0; t = x15 ^ x3; x15 = (t << 8) | (t >>> 24);
    x11 = (x11 + x15) | 0; t = x7 ^ x11; x7 = (t << 7) | (t >>> 25);
    // diagonal rounds
    x0 = (x0 + x5) | 0; t = x15 ^ x0; x15 = (t << 16) | (t >>> 16);
    x10 = (x10 + x15) | 0; t = x5 ^ x10; x5 = (t << 12) | (t >>> 20);
    x0 = (x0 + x5) | 0; t = x15 ^ x0; x15 = (t << 8) | (t >>> 24);
    x10 = (x10 + x15) | 0; t = x5 ^ x10; x5 = (t << 7) | (t >>> 25);
    x1 = (x1 + x6) | 0; t = x12 ^ x1; x12 = (t << 16) | (t >>> 16);
    x11 = (x11 + x12) | 0; t = x6 ^ x11; x6 = (t << 12) | (t >>> 20);
    x1 = (x1 + x6) | 0; t = x12 ^ x1; x12 = (t << 8) | (t >>> 24);
    x11 = (x11 + x12) | 0; t = x6 ^ x11; x6 = (t << 7) | (t >>> 25);
    x2 = (x2 + x7) | 0; t = x13 ^ x2; x13 = (t << 16) | (t >>> 16);
    x8 = (x8 + x13) | 0; t = x7 ^ x8; x7 = (t << 12) | (t >>> 20);
    x2 = (x2 + x7) | 0; t = x13 ^ x2; x13 = (t << 8) | (t >>> 24);
    x8 = (x8 + x13) | 0; t = x7 ^ x8; x7 = (t << 7) | (t >>> 25);
    x3 = (x3 + x4) | 0; t = x14 ^ x3; x14 = (t << 16) | (t >>> 16);
    x9 = (x9 + x14) | 0; t = x4 ^ x9; x4 = (t << 12) | (t >>> 20);
    x3 = (x3 + x4) | 0; t = x14 ^ x3; x14 = (t << 8) | (t >>> 24);
    x9 = (x9 + x14) | 0; t = x4 ^ x9; x4 = (t << 7) | (t >>> 25);
  }
  out[0] = x0 + j0; out[1] = x1 + j1; out[2] = x2 + j2; out[3] = x3 + j3;
  out[4] = x4 + j4; out[5] = x5 + j5; out[6] = x6 + j6; out[7] = x7 + j7;
  out[8] = x8 + j8; out[9] = x9 + j9; out[10] = x10 + j10; out[11] = x11 + j11;
  out[12] = x12 + j12; out[13] = x13 + j13; out[14] = x14 + j14; out[15] = x15 + j15;
  for (let i = 0; i < 8; i++) cacheKey[i] = key[i];
  cacheKey[8] = counter;
}

function blockWords(key: RngState, counter: number): Uint32Array {
  for (let i = 0; i < 8; i++) if (cacheKey[i] !== key[i]) return computeBlock(key, counter), out;
  if (cacheKey[8] !== counter) computeBlock(key, counter);
  return out;
}

/** Exposed for the RFC 8439 test vector check. */
export function chachaBlockForTest(key: number[], counter: number, nonce: [number, number, number]): number[] {
  // general version (with nonce) used only by tests to validate the core
  const st = [C0, C1, C2, C3, ...key.map((k) => k >>> 0), counter >>> 0, ...nonce.map((n) => n >>> 0)];
  const w = new Uint32Array(st);
  const q = (a: number, b: number, c: number, d: number) => {
    w[a] += w[b]; w[d] ^= w[a]; w[d] = (w[d] << 16) | (w[d] >>> 16);
    w[c] += w[d]; w[b] ^= w[c]; w[b] = (w[b] << 12) | (w[b] >>> 20);
    w[a] += w[b]; w[d] ^= w[a]; w[d] = (w[d] << 8) | (w[d] >>> 24);
    w[c] += w[d]; w[b] ^= w[c]; w[b] = (w[b] << 7) | (w[b] >>> 25);
  };
  for (let i = 0; i < 10; i++) {
    q(0, 4, 8, 12); q(1, 5, 9, 13); q(2, 6, 10, 14); q(3, 7, 11, 15);
    q(0, 5, 10, 15); q(1, 6, 11, 12); q(2, 7, 8, 13); q(3, 4, 9, 14);
  }
  return Array.from(w, (v, i) => (v + st[i]) >>> 0);
}

/**
 * Uniform float in [0, 1) with 53 bits of precision. Each 64-byte block yields
 * 8 draws; state = [k0..k7, blockCounter, indexInBlock].
 */
export function nextRandom(state: Rng): number {
  const s = state.rng;
  let ctr = s[8];
  let idx = s[9] ?? 0;
  const w = blockWords(s, ctr);
  const a = w[idx * 2], b = w[idx * 2 + 1];
  idx++;
  if (idx === 8) { idx = 0; ctr++; }
  // replace the array so states shared by reference (structural sharing) never mutate
  state.rng = [s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], ctr, idx];
  return ((a >>> 5) * 67108864 + (b >>> 6)) / 9007199254740992;
}

/** Integer in [0, n). */
export function randInt(state: Rng, n: number): number {
  return Math.floor(nextRandom(state) * n);
}

export function shuffle<T>(state: Rng, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(state, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 32-bit FNV-1a hash (not for secrecy). */
export function hash32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Seed → RNG state. A 64-hex-char string is used directly as the 256-bit key
 * (what the server passes, from crypto.randomBytes(32)). Anything else (tests,
 * sandbox) is expanded deterministically — fine for reproducibility, NOT secret.
 */
export function seedFrom(input: string | number): RngState {
  const str = String(input);
  if (/^[0-9a-f]{64}$/i.test(str)) {
    const key: number[] = [];
    for (let i = 0; i < 8; i++) key.push(parseInt(str.slice(i * 8, i * 8 + 8), 16) >>> 0);
    return [...key, 0, 0];
  }
  const key: number[] = [];
  for (let i = 0; i < 8; i++) key.push(hash32(`${i}:${str}`));
  return [...key, 0, 0];
}

/** Derive an independent stream from a state + salt without advancing it. */
export function deriveRng(state: RngState, salt: string): Rng {
  const k = state.slice(0, 8).map((w, i) => (w ^ hash32(`${i}|${salt}`)) >>> 0);
  return { rng: [...k, 0, 0] };
}
