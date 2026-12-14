// Public API of @hexstead/engine.
export * from './types';
export * from './protocol';
export { buildGeometry, generateBoard, tileResource, LAYOUT_ROWS, TILE_COUNTS, NUMBER_TOKENS, PORT_KINDS } from './board';
export { nextRandom, randInt, shuffle, seedFrom, deriveRng, type Rng, type RngState } from './rng';

export {
  defaultSettings,
  validateSettings,
  TURN_TIMER_OPTIONS,
  RUSH_DICE_INTERVAL_OPTIONS,
  BANK_SIZE,
  DEV_DECK_COUNTS,
  PIECES,
} from './settings';
export { COSTS, canAfford, emptyCounts, totalCards, counts, normalizeCounts, isResource } from './counts';
export { balancedWeights, newBalancedDice, rollBalanced, rollRandom, fullDiceDeck } from './dice';

export { createGame, applyAction, applySystem, victoryPoints, cloneState, MAX_OPEN_OFFERS } from './engine';
export type { CreateGameOptions } from './engine';
export { legalActions, autoAction, pendingActors } from './legal';
export { playerView, redactEvent } from './view';
export { botAction, bankFromLog, estimateHands } from './bot';
export { pipsOf, vertexPips, vertexResources, rankByPips } from './strategy';

// UI helpers: work on a GameView (or a GameState — both satisfy RulesCtx).
export {
  publicVictoryPoints,
  legalSettlementVertices,
  legalRoadEdges,
  legalCityVertices,
  legalRobberTiles,
  robberCandidates,
  tradeRatios,
  canPlayDevCard,
  whatCanIDo,
  longestRoadLength,
  buildAccess,
  tradeWindow,
  respondWindow,
  handOf,
} from './rules';
export type { RulesCtx, CtxPlayer, WhatCanIDo, BuildAccess, Access, HandLike } from './rules';
