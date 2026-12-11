import { randomBytes, randomInt } from 'node:crypto';

/** Unambiguous alphabet: no 0/O, 1/I. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode(len = 5): string {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export function randomToken(): string {
  return randomBytes(24).toString('base64url');
}

export function randomId(): string {
  return randomBytes(9).toString('base64url');
}

/** Simple token bucket. `now` injectable for tests (defaults to Date.now). */
export class RateLimiter {
  private tokens: number;
  private last: number;
  constructor(
    private capacity: number,
    private perSecond: number,
    private now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }
  take(n = 1): boolean {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.perSecond);
    this.last = t;
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}

/** Sliding window limiter: at most `max` hits per `windowMs`. */
export class WindowLimiter {
  private hits: number[] = [];
  constructor(
    private max: number,
    private windowMs: number,
  ) {}
  take(): boolean {
    const now = Date.now();
    this.hits = this.hits.filter((h) => now - h < this.windowMs);
    if (this.hits.length >= this.max) return false;
    this.hits.push(now);
    return true;
  }
}

export function log(level: 'info' | 'warn' | 'error', msg: string, extra?: unknown): void {
  if (process.env.HEXSTEAD_QUIET && level !== 'error') return;
  const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${msg}`;
  if (level === 'error') console.error(line, extra ?? '');
  else if (extra !== undefined) console.log(line, extra);
  else console.log(line);
}
