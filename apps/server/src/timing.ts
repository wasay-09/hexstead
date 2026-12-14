/** Timer durations. Injectable so tests can shrink them or drive them with fake timers. */
export interface Timing {
  /** Length of one "second" for settings-based timers (turnTimer, rushDiceInterval). */
  secondMs: number;
  /** Floor for discard / robber / road building / special build timers in classic (rules §7). */
  minSubMs: number;
  rushSetupMs: number;
  rushDiscardMs: number;
  rushRobberMs: number;
  /** Rush trade offers expire after this long (system action expireTrade). */
  tradeExpiryMs: number;
  /** A room with no connected members is deleted after this long (the game is paused meanwhile). */
  emptyRoomMs: number;
  /** When everyone the game waits on is a disconnected human, auto-act after this long (any turn timer). */
  offlineGraceMs: number;
  /** Bot think time: uniform in [min, max] ms; quicker for discards, ~1–2 s for trade answers. */
  botThinkMs: [number, number];
  botQuickMs: [number, number];
  botReplyMs: [number, number];
  /** A bot's trade offer nobody accepted is cancelled after this long. */
  botOfferMs: number;
  /** Max bot actions per player per turn (classic) / per roll (rush) before falling back to the timeout default. */
  maxBotActions: number;
  /** Chat rate limit: max messages per window. */
  chatMax: number;
  chatWindowMs: number;
  /** Chat messages kept per room. */
  chatHistory: number;
  /** Max steps of autoAction per player per timeout. */
  maxAutoSteps: number;
}

export const DEFAULT_TIMING: Timing = {
  secondMs: 1000,
  minSubMs: 15_000,
  rushSetupMs: 15_000,
  rushDiscardMs: 15_000,
  rushRobberMs: 15_000,
  tradeExpiryMs: 10_000,
  emptyRoomMs: 5 * 60_000,
  offlineGraceMs: 5_000,
  botThinkMs: [600, 1600],
  botQuickMs: [300, 800],
  botReplyMs: [1000, 2000],
  botOfferMs: 4_000,
  maxBotActions: 60,
  chatMax: 5,
  chatWindowMs: 5_000,
  chatHistory: 100,
  maxAutoSteps: 10,
};
