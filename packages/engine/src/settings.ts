// Room settings: defaults per mode and clamp/repair of host input.
import type { DevCard, GameMode, GameSettings, MapLayout } from './types';

export const TURN_TIMER_OPTIONS = [15, 30, 60, 90, 120, 0] as const;
export const RUSH_DICE_INTERVAL_OPTIONS = [5, 8, 10, 15, 20] as const;

export const BANK_SIZE: Record<MapLayout, number> = { base: 19, extended: 24 };

export const DEV_DECK_COUNTS: Record<MapLayout, Record<DevCard, number>> = {
  base: { knight: 14, victoryPoint: 5, roadBuilding: 2, yearOfPlenty: 2, monopoly: 2 },
  extended: { knight: 20, victoryPoint: 5, roadBuilding: 3, yearOfPlenty: 3, monopoly: 3 },
};

export const PIECES = { roads: 15, settlements: 5, cities: 4 } as const;

export function defaultSettings(mode: GameMode = 'classic'): GameSettings {
  return {
    mode,
    map: 'base',
    maxPlayers: 4,
    victoryPoints: 10,
    discardLimit: mode === 'rush' ? 9 : 7,
    dice: 'balanced',
    friendlyRobber: true,
    turnTimer: 60,
    rushDiceInterval: 5,
    hideBankCards: false,
    privateRoom: true,
  };
}

const num = (v: unknown, fallback: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function clampInt(v: unknown, lo: number, hi: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

/** Snap to the nearest allowed option. A positive value never snaps to 0 ("off"). */
function nearest(v: unknown, options: readonly number[], fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  if (options.includes(v)) return v;
  if (v <= 0 && options.includes(0)) return 0;
  const positive = options.filter((o) => o > 0);
  let best = positive[0];
  for (const o of positive) if (Math.abs(o - v) < Math.abs(best - v)) best = o;
  return best;
}

/**
 * Merge a partial settings update into `current`, repairing anything invalid:
 * unknown/ill-typed values are ignored, numbers are clamped/snapped, rush forces
 * the base map and ≤ 4 players, base map allows 2–4 players and extended 5–6.
 * Switching mode without an explicit discardLimit applies the new mode's default.
 */
export function validateSettings(s: Partial<GameSettings>, current: GameSettings): GameSettings {
  const cur = { ...defaultSettings(current?.mode === 'rush' ? 'rush' : 'classic'), ...(current ?? {}) };
  const inp = (s ?? {}) as Partial<Record<keyof GameSettings, unknown>>;
  const mode: GameMode = inp.mode === 'classic' || inp.mode === 'rush' ? inp.mode : cur.mode === 'rush' ? 'rush' : 'classic';
  let map: MapLayout = inp.map === 'base' || inp.map === 'extended' ? inp.map : cur.map === 'extended' ? 'extended' : 'base';
  if (mode === 'rush') map = 'base';

  const modeChanged = mode !== cur.mode;
  const mapChanged = map !== cur.map;

  let maxPlayers = clampInt(num(inp.maxPlayers, cur.maxPlayers), 2, 6, 4);
  if (map === 'base') maxPlayers = Math.min(4, Math.max(2, maxPlayers));
  else maxPlayers = Math.min(6, Math.max(5, maxPlayers));
  if (mapChanged && typeof inp.maxPlayers !== 'number') maxPlayers = map === 'base' ? 4 : 6;

  const discardDefault = modeChanged ? defaultSettings(mode).discardLimit : cur.discardLimit;
  return {
    mode,
    map,
    maxPlayers,
    victoryPoints: clampInt(num(inp.victoryPoints, cur.victoryPoints), 3, 20, 10),
    discardLimit: clampInt(num(inp.discardLimit, discardDefault), 5, 20, defaultSettings(mode).discardLimit),
    dice: inp.dice === 'random' || inp.dice === 'balanced' ? inp.dice : cur.dice === 'random' ? 'random' : 'balanced',
    friendlyRobber: typeof inp.friendlyRobber === 'boolean' ? inp.friendlyRobber : !!cur.friendlyRobber,
    turnTimer: nearest(num(inp.turnTimer, cur.turnTimer), TURN_TIMER_OPTIONS, 60),
    rushDiceInterval: nearest(num(inp.rushDiceInterval, cur.rushDiceInterval), RUSH_DICE_INTERVAL_OPTIONS, 5),
    hideBankCards: typeof inp.hideBankCards === 'boolean' ? inp.hideBankCards : !!cur.hideBankCards,
    privateRoom: typeof inp.privateRoom === 'boolean' ? inp.privateRoom : cur.privateRoom !== false,
  };
}
