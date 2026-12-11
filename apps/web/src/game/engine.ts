// Every engine helper the UI uses goes through this module, so the rest of the
// app never imports the engine package directly.
import {
  canAfford as engineCanAfford,
  totalCards as engineTotalCards,
  type WhatCanIDo,
} from '@hexstead/engine';
import type { GameView, PlayerId, PublicPlayer, ResourceCounts } from './types';

export {
  COSTS,
  emptyCounts,
  generateBoard,
  seedFrom,
  legalSettlementVertices,
  legalRoadEdges,
  legalCityVertices,
  legalRobberTiles,
  robberCandidates,
  tradeRatios,
  canPlayDevCard,
  whatCanIDo,
  defaultSettings,
  validateSettings,
  createGame,
  applyAction,
  applySystem,
  playerView,
  redactEvent,
  autoAction,
  pendingActors,
} from '@hexstead/engine';

export type Abilities = WhatCanIDo;

/** Null-safe: spectators have no hand. */
export function totalCards(c: ResourceCounts | null | undefined): number {
  return c ? engineTotalCards(c) : 0;
}

export function canAfford(hand: ResourceCounts | null | undefined, cost: ResourceCounts): boolean {
  return !!hand && engineCanAfford(hand, cost);
}

export function playerById(view: GameView, id: PlayerId | null | undefined): PublicPlayer | undefined {
  return view.players.find((p) => p.id === id);
}

export function currentPlayerId(view: GameView): PlayerId | undefined {
  return view.players[view.currentPlayer]?.id;
}

/** Board-only check (no phase/turn rules): empty vertex respecting the distance rule. */
export function openVertices(view: Pick<GameView, 'board' | 'buildings'>): number[] {
  return view.board.vertices.filter((v) => !view.buildings[v.id] && !v.neighbors.some((n) => view.buildings[n])).map((v) => v.id);
}
