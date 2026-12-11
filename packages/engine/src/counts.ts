// Resource-count helpers and building costs. Pure functions, no state.
import { RESOURCES, type Resource, type ResourceCounts } from './types';

export function emptyCounts(): ResourceCounts {
  return { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
}

/** Build a full ResourceCounts from a partial one (missing = 0). */
export function counts(partial: Partial<ResourceCounts> = {}): ResourceCounts {
  const c = emptyCounts();
  for (const r of RESOURCES) c[r] = partial[r] ?? 0;
  return c;
}

export function totalCards(c: ResourceCounts): number {
  let n = 0;
  for (const r of RESOURCES) n += c[r] ?? 0;
  return n;
}

/** True when `have` holds at least `cost` of every resource. */
export function canAfford(have: ResourceCounts, cost: ResourceCounts): boolean {
  for (const r of RESOURCES) if ((have[r] ?? 0) < (cost[r] ?? 0)) return false;
  return true;
}

export function addInto(target: ResourceCounts, src: ResourceCounts): void {
  for (const r of RESOURCES) target[r] += src[r];
}

export function subInto(target: ResourceCounts, src: ResourceCounts): void {
  for (const r of RESOURCES) target[r] -= src[r];
}

export function isResource(x: unknown): x is Resource {
  return typeof x === 'string' && (RESOURCES as readonly string[]).includes(x);
}

/** Resource types with a non-zero count. */
export function typesIn(c: ResourceCounts): Resource[] {
  return RESOURCES.filter((r) => c[r] > 0);
}

/**
 * Validate untrusted counts from the wire: an object whose keys are resources
 * and values non-negative integers. Missing keys = 0. Returns null if invalid.
 */
export function normalizeCounts(input: unknown): ResourceCounts | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = emptyCounts();
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!isResource(k)) {
      if (v === 0 || v === undefined) continue;
      return null;
    }
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 1000) return null;
    out[k] = v;
  }
  return out;
}

export const COSTS: Record<'road' | 'settlement' | 'city' | 'devCard', ResourceCounts> = {
  road: counts({ brick: 1, lumber: 1 }),
  settlement: counts({ brick: 1, lumber: 1, wool: 1, grain: 1 }),
  city: counts({ grain: 2, ore: 3 }),
  devCard: counts({ wool: 1, grain: 1, ore: 1 }),
};
