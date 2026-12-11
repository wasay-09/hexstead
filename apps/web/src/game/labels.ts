import type { DevCard, PlayerColor, Resource, TileKind } from './types';

export const RESOURCE_LABEL: Record<Resource, string> = {
  brick: 'Brick',
  lumber: 'Timber',
  wool: 'Wool',
  grain: 'Grain',
  ore: 'Ore',
};

export const TERRAIN_LABEL: Record<TileKind, string> = {
  brick: 'Clay pit',
  lumber: 'Pinewood',
  wool: 'Meadow',
  grain: 'Wheatfield',
  ore: 'Ridge',
  desert: 'Dunes',
};

export const DEV_LABEL: Record<DevCard, string> = {
  knight: 'Ranger',
  victoryPoint: 'Landmark',
  roadBuilding: 'Trailblazer',
  yearOfPlenty: 'Good Harvest',
  monopoly: 'Corner the Market',
};

export const DEV_BLURB: Record<DevCard, string> = {
  knight: 'Move the bandit to a new tile and take a card from someone settled there. Counts toward Largest Patrol.',
  victoryPoint: 'Worth 1 point. Stays hidden in your hand until the game ends.',
  roadBuilding: 'Lay 2 roads for free.',
  yearOfPlenty: 'Take any 2 resources from the bank.',
  monopoly: 'Name a resource. Every other player hands you all of theirs.',
};

export const BANDIT = 'bandit';
export const ARMY_LABEL = 'Largest Patrol';
export const ROAD_LABEL = 'Longest Road';

export const COLOR_LABEL: Record<PlayerColor, string> = {
  red: 'Ember',
  blue: 'Cobalt',
  orange: 'Amber',
  white: 'Chalk',
  green: 'Fern',
  purple: 'Violet',
};

export function colorVar(c: PlayerColor): string {
  return `var(--pc-${c})`;
}
export function colorInkVar(c: PlayerColor): string {
  return `var(--pc-${c}-ink)`;
}

/** Dots under a number token: how many of the 36 dice outcomes give that sum. */
export function pips(n: number): number {
  return 6 - Math.abs(7 - n);
}

export const TURN_TIMERS = [15, 30, 60, 90, 120, 0] as const;
export const RUSH_INTERVALS = [5, 8, 10, 15, 20] as const;
