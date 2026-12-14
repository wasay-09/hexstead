// ─────────────────────────────────────────────────────────────────────────────
// Hexstead shared contract. Engine, server and web client all import from here.
// Changing a type here is a contract change: tell the other packages.
// ─────────────────────────────────────────────────────────────────────────────

export const RESOURCES = ['brick', 'lumber', 'wool', 'grain', 'ore'] as const;
export type Resource = (typeof RESOURCES)[number];
export type ResourceCounts = Record<Resource, number>;

export type TileKind = Resource | 'desert';

export const DEV_CARDS = ['knight', 'victoryPoint', 'roadBuilding', 'yearOfPlenty', 'monopoly'] as const;
export type DevCard = (typeof DEV_CARDS)[number];

export type PlayerColor = 'red' | 'blue' | 'orange' | 'white' | 'green' | 'purple';
export const PLAYER_COLORS: PlayerColor[] = ['red', 'blue', 'orange', 'white', 'green', 'purple'];

export type PlayerId = string; // stable per seat, e.g. "p0"

/** Computer player strength (see bot.ts). */
export const BOT_LEVELS = ['easy', 'medium', 'hard'] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];
export type TileId = number;
export type VertexId = number;
export type EdgeId = number;

// ── Board (static after generation; coordinates in hex-size units, size = 1) ──

export interface Tile {
  id: TileId;
  /** Centre of the hex. Pointy-top hexes, circumradius 1. */
  x: number;
  y: number;
  kind: TileKind;
  /** Number token 2–12, null for desert. */
  number: number | null;
  vertices: VertexId[]; // 6, clockwise from top
  edges: EdgeId[]; // 6
  neighbors: TileId[];
}

export interface Vertex {
  id: VertexId;
  x: number;
  y: number;
  tiles: TileId[]; // 1–3 adjacent tiles
  edges: EdgeId[]; // 2–3
  neighbors: VertexId[]; // vertices one edge away
  port: PortKind | null;
}

export interface Edge {
  id: EdgeId;
  vertices: [VertexId, VertexId];
  tiles: TileId[]; // 1–2
}

/** 'generic' = 3:1 any resource; a Resource = 2:1 of that resource. */
export type PortKind = 'generic' | Resource;

export interface Port {
  kind: PortKind;
  edge: EdgeId; // the coastal edge the port sits on
  vertices: [VertexId, VertexId];
  /** Point in the sea where the port marker is drawn. */
  x: number;
  y: number;
}

export interface Board {
  layout: MapLayout;
  tiles: Tile[];
  vertices: Vertex[];
  edges: Edge[];
  ports: Port[];
}

// ── Settings (room options chosen by the host) ───────────────────────────────

export type GameMode = 'classic' | 'rush';
/** 'base' = 19 tiles, 3–4 players. 'extended' = 30 tiles, 5–6 players. */
export type MapLayout = 'base' | 'extended';
export type DiceMode = 'random' | 'balanced';

export interface GameSettings {
  mode: GameMode;
  /** Rush is base map only. */
  map: MapLayout;
  maxPlayers: number; // base: 2–4, extended: 5–6 (lobby enforces; rush: 2–4)
  victoryPoints: number; // points to win, 3–20 (default 10)
  discardLimit: number; // 5–20: a 7 makes anyone holding MORE than this discard half (default 7, rush 9)
  dice: DiceMode; // default 'balanced'
  friendlyRobber: boolean; // robber can't block/steal from players with < 3 public VP (default true)
  /** Classic: seconds per turn; 0 = no timer. One of 15, 30, 60, 90, 120, 0. Default 60. */
  turnTimer: number;
  /** Rush: seconds between automatic dice rolls. One of 5, 8, 10, 15, 20. Default 5. */
  rushDiceInterval: number;
  hideBankCards: boolean; // clients don't see bank counts
  privateRoom: boolean; // hidden from the public room list (default true)
}

// ── Players & game state ─────────────────────────────────────────────────────

export interface PlayerState {
  id: PlayerId;
  name: string;
  color: PlayerColor;
  seat: number; // turn order index
  resources: ResourceCounts;
  devCards: DevCard[]; // in hand, playable subject to rules
  /** Dev cards bought this turn (can't be played this turn, except VP counts). */
  devCardsBoughtThisTurn: DevCard[];
  playedKnights: number;
  /** Remaining pieces. */
  settlementsLeft: number;
  citiesLeft: number;
  roadsLeft: number;
  hasLongestRoad: boolean;
  hasLargestArmy: boolean;
  longestRoadLength: number;
  connected: boolean;
  /** Stats for the end screen. */
  stats: PlayerStats;
}

export interface PlayerStats {
  resourcesGained: ResourceCounts; // from rolls + setup
  resourcesStolen: number;
  resourcesLostToRobber: number; // discards + steals against them
  devCardsBought: number;
  tradesMade: number;
}

export type Phase =
  | 'setup' // initial placements (snake order)
  | 'preRoll' // current player may play a dev card or roll
  | 'discard' // after a 7: players over the limit discard (simultaneous)
  | 'moveRobber' // current player must move the robber
  | 'steal' // current player must choose a victim
  | 'main' // build / trade / play dev card / end turn
  | 'roadBuilding' // placing free roads from Road Building
  | 'specialBuild' // 5–6 players: a requester builds between turns
  | 'rush' // rush mode, after setup: everyone acts in parallel
  | 'gameOver';

export interface SetupState {
  round: 1 | 2;
  /** Next thing the current player must place. */
  step: 'settlement' | 'road';
  /** Settlement just placed this step (the road must touch it). */
  lastSettlement: VertexId | null;
}

export interface TradeOffer {
  id: string;
  from: PlayerId; // proposer
  /** What `from` gives. */
  give: ResourceCounts;
  /** What `from` wants in return. */
  get: ResourceCounts;
  /** Players that may answer; for an offer by the current player, everyone else. */
  to: PlayerId[];
  responses: Record<PlayerId, 'pending' | 'accepted' | 'declined'>;
  /** If this is a counter-offer, the offer it answers. */
  counterTo: string | null;
  createdAt: number; // turn-relative action counter, for ordering
}

export interface DiceState {
  mode: DiceMode;
  /** Balanced dice internal state (server-only; stripped from views). */
  balanced: BalancedDiceState | null;
}

export interface BalancedDiceState {
  /** Remaining (d1,d2) combinations of the 36-card deck. */
  deck: [number, number][];
  /** Last (up to) 5 sums rolled, oldest first. */
  recent: number[];
  /** 7s rolled, per roller. */
  sevens: Record<PlayerId, number>;
  totalSevens: number;
  /** Players who have rolled at least once. */
  rollers: PlayerId[];
  /** Current run of 7s by one roller (other sums don't break it). */
  sevenStreak: { player: PlayerId; count: number } | null;
}

export interface GameState {
  id: string;
  settings: GameSettings;
  board: Board;
  players: PlayerState[]; // in seat (turn) order
  bank: ResourceCounts;
  devDeck: DevCard[]; // top = last element (server-only)
  robber: TileId;
  /** Owner by vertex / edge. */
  buildings: Record<VertexId, { owner: PlayerId; kind: 'settlement' | 'city' }>;
  roads: Record<EdgeId, PlayerId>;
  phase: Phase;
  setup: SetupState | null;
  currentPlayer: number; // seat index
  turn: number; // 1-based, increments when a player starts a turn after setup
  dice: [number, number] | null; // last roll this turn
  diceState: DiceState;
  diceHistory: number[]; // every sum rolled, for the stats screen
  /** Players that still owe a discard, and how many cards. */
  pendingDiscards: Record<PlayerId, number>;
  /** Free roads left from Road Building, per player (rush allows several at once). */
  freeRoads: Record<PlayerId, number>;
  /** Classic: a dev card was played this turn. Rush: per player, since the last roll (see RushState). */
  devCardPlayedThisTurn: boolean;
  /** 5–6 players: who asked for a Special Build Phase after the current turn, in request order. */
  specialBuildQueue: PlayerId[];
  /** During phase 'specialBuild': whose special build it is. */
  specialBuilder: PlayerId | null;
  /** Phase to return to after discard/robber in classic ('main' or 'preRoll' for a pre-roll knight). */
  returnPhase: Phase | null;
  trades: TradeOffer[]; // open offers this turn
  winner: PlayerId | null;
  /** Rush mode bookkeeping (see rules doc). */
  rush: RushState | null;
  log: LogEntry[];
  actionCounter: number;
  rng: number[]; // ChaCha20 PRNG state [key×8, counter, index] (server-only; see rng.ts)
}

export interface RushState {
  /** Seat index of who moves the robber on the next 7 (rotates each 7). */
  nextRobberSeat: number;
  /** A robber move in progress (from a 7 or a knight). Only one at a time. */
  robber: { player: PlayerId; step: 'move' | 'steal'; candidates: PlayerId[] } | null;
  /** Players who voted to roll now. */
  votes: PlayerId[];
  /** Per player: played a dev card since the last roll. */
  devPlayedSinceRoll: Record<PlayerId, boolean>;
  /** Per player: dev cards bought since the last roll (not playable until the next roll). */
  boughtSinceRoll: Record<PlayerId, DevCard[]>;
  rolls: number;
}

// ── Actions (client → engine). `player` is set by the server, never trusted from the wire. ──

export type Action =
  | { type: 'placeSettlement'; vertex: VertexId }
  | { type: 'placeRoad'; edge: EdgeId }
  | { type: 'placeCity'; vertex: VertexId }
  | { type: 'rollDice' }
  | { type: 'discard'; resources: ResourceCounts }
  | { type: 'moveRobber'; tile: TileId }
  | { type: 'steal'; victim: PlayerId }
  | { type: 'buyDevCard' }
  | { type: 'playKnight' }
  | { type: 'playRoadBuilding' }
  | { type: 'playYearOfPlenty'; resources: [Resource, Resource] }
  | { type: 'playMonopoly'; resource: Resource }
  | { type: 'bankTrade'; give: ResourceCounts; get: ResourceCounts }
  | { type: 'offerTrade'; give: ResourceCounts; get: ResourceCounts; to?: PlayerId[]; counterTo?: string }
  | { type: 'respondTrade'; offerId: string; response: 'accept' | 'decline' }
  | { type: 'confirmTrade'; offerId: string; withPlayer: PlayerId }
  | { type: 'cancelTrade'; offerId: string }
  | { type: 'endTurn' } // classic: end turn; specialBuild: end your special build
  | { type: 'requestSpecialBuild' } // 5–6 players, not your turn
  | { type: 'voteRoll' }; // rush

/** Actions only the server issues (timers). Applied with applySystem(). */
export type SystemAction =
  | { type: 'rushRoll' } // rush dice timer fired (or all votes in)
  | { type: 'expireTrade'; offerId: string }
  | { type: 'setConnected'; player: PlayerId; connected: boolean };

export type ActionType = Action['type'];

export interface ActionResult {
  ok: boolean;
  error?: string;
  state: GameState;
  events: GameEvent[];
}

// ── Events (engine → server → clients) drive animations and the log. ──
// The server redacts events per recipient (see `redactEvent`).

export type GameEvent =
  | { type: 'gameStarted' }
  | { type: 'turnStarted'; player: PlayerId; turn: number }
  | { type: 'diceRolled'; player: PlayerId; dice: [number, number] }
  | {
      type: 'resourcesProduced';
      /** One entry per (tile → player) payout, for flying-card animations. */
      payouts: { player: PlayerId; tile: TileId; resource: Resource; count: number }[];
      /** Tiles that produced nothing because of the robber. */
      blocked: TileId[];
      /** Resources the bank couldn't pay out. */
      shortages: Resource[];
    }
  | { type: 'setupResources'; player: PlayerId; payouts: { tile: TileId; resource: Resource; count: number }[] }
  | { type: 'built'; player: PlayerId; piece: 'road' | 'settlement' | 'city'; at: number; free: boolean }
  | { type: 'discardRequired'; players: Record<PlayerId, number> }
  | { type: 'discarded'; player: PlayerId; resources: ResourceCounts | null; count: number }
  | { type: 'robberMoved'; player: PlayerId; tile: TileId }
  /** `resource` is null for anyone other than thief and victim. */
  | { type: 'stolen'; thief: PlayerId; victim: PlayerId; resource: Resource | null }
  | { type: 'nothingToSteal'; player: PlayerId }
  /** `card` is null for everyone but the buyer. */
  | { type: 'devCardBought'; player: PlayerId; card: DevCard | null }
  | { type: 'devCardPlayed'; player: PlayerId; card: Exclude<DevCard, 'victoryPoint'> }
  | { type: 'yearOfPlenty'; player: PlayerId; resources: Resource[] }
  | { type: 'monopoly'; player: PlayerId; resource: Resource; taken: Record<PlayerId, number>; total: number }
  | { type: 'bankTraded'; player: PlayerId; give: ResourceCounts; get: ResourceCounts }
  | { type: 'tradeOffered'; offer: TradeOffer }
  | { type: 'tradeResponded'; offerId: string; player: PlayerId; response: 'accepted' | 'declined' }
  | { type: 'tradeCompleted'; offerId: string; from: PlayerId; to: PlayerId; give: ResourceCounts; get: ResourceCounts }
  /** `reason` (added): why the offer closed. Optional for backward compatibility. */
  | { type: 'tradeCancelled'; offerId: string; reason?: 'cancelled' | 'expired' | 'declined' | 'turnEnded' }
  | { type: 'longestRoad'; player: PlayerId | null; length: number }
  | { type: 'largestArmy'; player: PlayerId | null; knights: number }
  | { type: 'turnEnded'; player: PlayerId }
  | { type: 'autoAction'; player: PlayerId; action: ActionType } // timer ran out
  | { type: 'specialBuildRequested'; player: PlayerId }
  | { type: 'specialBuildStarted'; player: PlayerId }
  | { type: 'rollVoted'; player: PlayerId; votes: number; needed: number }
  | { type: 'robberTurn'; player: PlayerId; reason: 'seven' | 'knight' }
  | { type: 'friendlyRobberNoTiles'; player: PlayerId }
  | { type: 'bankShortage'; resource: Resource }
  | { type: 'gameOver'; winner: PlayerId; points: Record<PlayerId, number> };

export interface LogEntry {
  n: number;
  event: GameEvent;
}

// ── Per-player view (what the server sends; hidden info removed) ─────────────

export interface PublicPlayer {
  id: PlayerId;
  name: string;
  color: PlayerColor;
  seat: number;
  resourceCount: number;
  devCardCount: number;
  playedKnights: number;
  settlementsLeft: number;
  citiesLeft: number;
  roadsLeft: number;
  hasLongestRoad: boolean;
  hasLargestArmy: boolean;
  longestRoadLength: number;
  /** Points everyone can see (excludes hidden VP cards). */
  publicVictoryPoints: number;
  connected: boolean;
  /** Only present at game over. */
  stats?: PlayerStats;
  /** Only present at game over (revealed). */
  revealedDevCards?: DevCard[];
  /** Only present at game over (revealed). */
  revealedResources?: ResourceCounts;
}

export interface PrivateHand {
  resources: ResourceCounts;
  devCards: DevCard[];
  devCardsBoughtThisTurn: DevCard[];
  victoryPoints: number; // including hidden VP cards
}

export interface GameView {
  id: string;
  settings: GameSettings;
  board: Board;
  players: PublicPlayer[];
  me: PlayerId | null; // null for spectators
  hand: PrivateHand | null;
  /** null when settings.hideBankCards. */
  bank: ResourceCounts | null;
  devDeckCount: number;
  robber: TileId;
  buildings: GameState['buildings'];
  roads: GameState['roads'];
  phase: Phase;
  setup: SetupState | null;
  currentPlayer: number;
  turn: number;
  dice: [number, number] | null;
  diceHistory: number[];
  pendingDiscards: Record<PlayerId, number>;
  freeRoads: Record<PlayerId, number>;
  devCardPlayedThisTurn: boolean;
  specialBuildQueue: PlayerId[];
  specialBuilder: PlayerId | null;
  /** Rush public state (same shape as RushState). */
  rush: RushState | null;
  trades: TradeOffer[];
  winner: PlayerId | null;
  /** Unix ms when the current timer expires, null if no timer. Set by server. */
  deadline: number | null;
  log: LogEntry[];
}

// ── Engine API (implemented in src/index.ts) ─────────────────────────────────
//
// createGame(opts: { id: string; seed: number | string; settings: GameSettings;
//   players: { id: PlayerId; name: string; color: PlayerColor }[] }): GameState
//   — seats shuffled with the game RNG; throws on a bad player count (2–4 base, 2–6 extended).
// applyAction(state: GameState, player: PlayerId, action: Action): ActionResult
//   — pure: never mutates the input; returns ok:false + error (input state, no events) on illegal moves.
// applySystem(state: GameState, action: SystemAction): ActionResult
//   — rushRoll is refused while a discard or robber move is pending (the server pauses its timer).
//   — setConnected never fails; in Rush it may trigger the roll if every connected player has voted.
// pendingActors(state: GameState): PlayerId[]  — who the game is waiting on (for timers); [] in Rush when idle.
// legalActions(state: GameState, player: PlayerId): Action[]
//   — every legal action (discards / player-trade offers are a sample set).
// autoAction(state: GameState, player: PlayerId): Action | null
//   — what to do when this player's timer runs out (null when nothing is required of them).
// playerView(state: GameState, viewer: PlayerId | null): GameView (deadline: null)
//   — rush.boughtSinceRoll only contains the viewer's own entry.
// redactEvent(event: GameEvent, viewer: PlayerId | null): GameEvent
// victoryPoints(state: GameState, player: PlayerId): number  (incl. hidden VP cards)
// publicVictoryPoints(stateOrView, player): number
// defaultSettings(mode?) / validateSettings(partial, current)
//
// UI helpers (accept a GameView or a GameState):
//   legalSettlementVertices(view, player), legalRoadEdges(view, player), legalCityVertices(view, player)
//     — permission + pieces + location; NOT cost (use whatCanIDo / canAfford for that).
//   legalRobberTiles(view, player) — [] unless it's this player's robber move; friendly-robber aware.
//   robberCandidates(view, player, tile), tradeRatios(view, player), canPlayDevCard(view, player, card),
//   whatCanIDo(view, player), COSTS, canAfford, emptyCounts, totalCards.
