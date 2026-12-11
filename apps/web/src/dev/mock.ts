// Dev-only fake data: a believable mid-game GameView and a GameSource that can
// replay scripted event batches, so screens and animations can be built
// without the engine or the server.
import type {
  Action,
  ActionType,
  ChatMessage,
  GameEvent,
  GameSettings,
  GameView,
  MapLayout,
  PlayerColor,
  PublicPlayer,
  ResourceCounts,
  RoomInfo,
  TradeOffer,
} from '../game/types';
import { RESOURCES } from '../game/types';
import { generateBoard, openVertices, emptyCounts, seedFrom } from '../game/engine';
import type { GameSource } from '../game/source';
import type { FeedItem } from '../net/client';

export const MOCK_SETTINGS: GameSettings = {
  mode: 'classic',
  map: 'base',
  maxPlayers: 4,
  victoryPoints: 10,
  discardLimit: 7,
  dice: 'balanced',
  friendlyRobber: true,
  turnTimer: 60,
  rushDiceInterval: 5,
  hideBankCards: false,
  privateRoom: true,
};

const NAMES = ['Wren', 'Tomasz', 'Ifeoma', 'Juniper', 'Kasimir', 'Odalys'];
const COLORS: PlayerColor[] = ['red', 'blue', 'orange', 'white', 'green', 'purple'];

function c(p: Partial<ResourceCounts>): ResourceCounts {
  return { ...emptyCounts(), ...p };
}

export function mockView(opts: { players?: number; layout?: MapLayout; mode?: 'classic' | 'rush'; seed?: number; phase?: GameView['phase']; over?: boolean } = {}): GameView {
  const n = opts.players ?? 4;
  const layout = opts.layout ?? (n > 4 ? 'extended' : 'base');
  const board = generateBoard({ layout, rng: { rng: seedFrom(opts.seed ?? 7) } });
  const players: PublicPlayer[] = Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    name: NAMES[i],
    color: COLORS[i],
    seat: i,
    resourceCount: [6, 3, 9, 2, 4, 5][i],
    devCardCount: [2, 0, 1, 3, 1, 0][i],
    playedKnights: [1, 0, 3, 1, 0, 2][i],
    settlementsLeft: 3,
    citiesLeft: 4,
    roadsLeft: 11,
    hasLongestRoad: i === 1,
    hasLargestArmy: i === 2,
    longestRoadLength: [3, 6, 4, 2, 3, 2][i],
    publicVictoryPoints: [4, 5, 5, 3, 3, 2][i],
    connected: i !== 3,
  }));
  const view: GameView = {
    id: `mock-${opts.seed ?? 7}-${layout}`,
    settings: { ...MOCK_SETTINGS, mode: opts.mode ?? 'classic', map: layout, maxPlayers: n, rushDiceInterval: 8 },
    board,
    players,
    me: 'p0',
    hand: { resources: c({ brick: 2, lumber: 1, wool: 0, grain: 2, ore: 1 }), devCards: ['knight', 'victoryPoint', 'monopoly'], devCardsBoughtThisTurn: ['yearOfPlenty'], victoryPoints: 5 },
    bank: c({ brick: 12, lumber: 9, wool: 14, grain: 7, ore: 11 }),
    devDeckCount: 14,
    robber: board.tiles.find((t) => t.kind === 'desert')!.id,
    buildings: {},
    roads: {},
    phase: opts.phase ?? 'main',
    setup: null,
    currentPlayer: 0,
    turn: 14,
    dice: [4, 4],
    diceHistory: [8, 6, 5, 9, 7, 10, 4, 8, 6, 11, 3, 8, 9, 5, 6, 7, 2, 8, 10, 6, 9, 5, 4, 8, 7, 6, 12, 9, 5, 8],
    pendingDiscards: {},
    freeRoads: {},
    devCardPlayedThisTurn: false,
    specialBuildQueue: [],
    specialBuilder: null,
    rush: null,
    trades: [],
    winner: null,
    deadline: Date.now() + 42000,
    log: [],
  };
  // place 2 settlements + roads per player at legal spots, then upgrade one
  const tmp = { ...view, phase: 'setup' as const };
  for (let round = 0; round < 2; round++) {
    for (const p of players) {
      const legal = openVertices(tmp).filter((v) => board.vertices[v].tiles.length === 3);
      const v = legal[(p.seat * 7 + round * 13 + 3) % legal.length];
      tmp.buildings = { ...tmp.buildings, [v]: { owner: p.id, kind: 'settlement' } };
      const e = board.vertices[v].edges.find((x) => tmp.roads[x] === undefined)!;
      tmp.roads = { ...tmp.roads, [e]: p.id };
      // a second road extending from the far end
      const far = board.edges[e].vertices.find((x) => x !== v)!;
      const e2 = board.vertices[far].edges.find((x) => x !== e && tmp.roads[x] === undefined);
      if (e2 !== undefined && round === 0) tmp.roads = { ...tmp.roads, [e2]: p.id };
    }
  }
  view.buildings = tmp.buildings;
  view.roads = tmp.roads;
  const firstOf = (pid: string) => Number(Object.entries(view.buildings).find(([, b]) => b.owner === pid)![0]);
  view.buildings[firstOf('p1')] = { owner: 'p1', kind: 'city' };
  view.buildings[firstOf('p2')] = { owner: 'p2', kind: 'city' };
  view.buildings[firstOf('p0')] = { owner: 'p0', kind: 'city' };

  const offer: TradeOffer = {
    id: 'o1',
    from: 'p2',
    give: c({ ore: 2 }),
    get: c({ brick: 1, grain: 1 }),
    to: ['p0', 'p1', 'p3'].slice(0, n - 1),
    responses: { p0: 'pending', p1: 'declined', p3: 'pending' },
    counterTo: null,
    createdAt: 1,
  };
  view.trades = opts.phase === 'preRoll' ? [] : [offer];
  if (opts.mode === 'rush') {
    view.phase = 'rush';
    view.rush = { nextRobberSeat: 2, robber: null, votes: ['p1'], devPlayedSinceRoll: {}, boughtSinceRoll: { p0: ['yearOfPlenty'] }, rolls: 31 };
    view.deadline = Date.now() + 6000;
  }
  const ev = (event: GameEvent, i: number) => ({ n: i, event });
  const events: GameEvent[] = [
    { type: 'turnStarted', player: 'p0', turn: 14 },
    { type: 'diceRolled', player: 'p0', dice: [4, 4] },
    { type: 'resourcesProduced', payouts: [{ player: 'p0', tile: 3, resource: 'grain', count: 2 }, { player: 'p2', tile: 9, resource: 'ore', count: 1 }], blocked: [], shortages: [] },
    { type: 'built', player: 'p0', piece: 'road', at: 4, free: false },
    { type: 'tradeOffered', offer },
    { type: 'stolen', thief: 'p2', victim: 'p0', resource: 'wool' },
    { type: 'devCardPlayed', player: 'p1', card: 'knight' },
    { type: 'longestRoad', player: 'p1', length: 6 },
  ];
  view.log = events.map(ev);

  if (opts.over) {
    view.phase = 'gameOver';
    view.winner = 'p1';
    view.deadline = null;
    view.trades = [];
    view.players = view.players.map((p, i) => ({
      ...p,
      publicVictoryPoints: [8, 10, 7, 5, 4, 3][i],
      revealedDevCards: i === 1 ? ['victoryPoint', 'victoryPoint', 'knight'] : i === 0 ? ['victoryPoint'] : [],
      stats: {
        resourcesGained: c({ brick: 7 + i, lumber: 9 - i, wool: 6 + (i % 3), grain: 11 - i, ore: 5 + i * 2 }),
        resourcesStolen: [2, 4, 1, 0, 3, 1][i],
        resourcesLostToRobber: [5, 2, 7, 3, 1, 2][i],
        devCardsBought: [3, 5, 4, 1, 2, 0][i],
        tradesMade: [4, 6, 2, 5, 3, 1][i],
      },
    }));
  }
  return view;
}

export function mockRoom(view?: GameView, opts: { you?: string; status?: RoomInfo['status'] } = {}): RoomInfo {
  const players = (view?.players ?? mockView().players).map((p, i) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    isHost: i === 0,
    ready: i !== 2,
    connected: i !== 3,
  }));
  return { code: 'K7QX2', hostId: 'p0', settings: view?.settings ?? MOCK_SETTINGS, players, status: opts.status ?? 'lobby', spectators: 1 };
}

export const MOCK_CHAT: ChatMessage[] = [
  { id: 'c1', from: 'system', name: '', text: 'Wren opened the room.', at: 1 },
  { id: 'c2', from: 'p1', name: 'Tomasz', text: 'anyone got ore? paying well', at: 2 },
  { id: 'c3', from: 'p2', name: 'Ifeoma', text: 'not for you, road hog', at: 3 },
  { id: 'c4', from: 'p0', name: 'Wren', text: 'ha. let’s roll', at: 4 },
];

/** A GameSource over a static view that can replay scripted event batches. */
export class MockSource implements GameSource {
  kind = 'mock' as const;
  private ls = new Set<() => void>();
  private feeds = new Set<(i: FeedItem) => void>();
  private pending: Record<number, ActionType> = {};
  private seq = 1;
  constructor(
    public view: GameView,
    private chatLog: ChatMessage[] = MOCK_CHAT,
  ) {}
  subscribe = (l: () => void) => {
    this.ls.add(l);
    return () => {
      this.ls.delete(l);
    };
  };
  private emit() {
    this.ls.forEach((l) => l());
  }
  getView = () => this.view;
  getChat = () => this.chatLog;
  getPending = () => this.pending;
  onFeed = (l: (i: FeedItem) => void) => {
    this.feeds.add(l);
    return () => {
      this.feeds.delete(l);
    };
  };
  act = (a: Action) => {
    const s = this.seq++;
    this.pending = { ...this.pending, [s]: a.type };
    this.emit();
    setTimeout(() => {
      const p = { ...this.pending };
      delete p[s];
      this.pending = p;
      this.emit();
    }, 400);
    return s;
  };
  chat = (text: string) => {
    this.chatLog = [...this.chatLog, { id: String(Math.random()), from: this.view.me ?? 'p0', name: 'Wren', text, at: Date.now() }];
    this.emit();
  };
  isHost = () => true;
  rematch = () => {};
  leave = () => {};
  roomCode = () => 'K7QX2';
  /** Feed events then the next view, the same order the server uses. */
  play(events: GameEvent[], next: GameView) {
    this.feeds.forEach((f) => f({ kind: 'events', events }));
    this.view = { ...next, log: [...next.log, ...events.map((event, i) => ({ n: next.log.length + i + 100, event }))] };
    this.emit();
    this.feeds.forEach((f) => f({ kind: 'view', view: this.view }));
  }
}

export function demoBatches(v: GameView): { label: string; run: (s: MockSource) => void }[] {
  const tilesWith = (n: number) => v.board.tiles.filter((t) => t.number === n);
  const owners = (tileId: number) =>
    v.board.tiles[tileId].vertices.map((x) => v.buildings[x]).filter((b): b is NonNullable<typeof b> => !!b);
  return [
    {
      label: 'Roll + production',
      run: (s) => {
        const cur = s.view;
        const sum = [5, 6, 8, 9, 4, 10][Math.floor(Math.random() * 6)];
        const d1 = Math.max(1, Math.min(6, sum - 3));
        const dice: [number, number] = [d1, sum - d1];
        const payouts = tilesWith(sum).flatMap((t) =>
          owners(t.id).map((b) => ({ player: b.owner, tile: t.id, resource: t.kind as (typeof RESOURCES)[number], count: b.kind === 'city' ? 2 : 1 })),
        );
        const blocked = tilesWith(sum).filter((t) => t.id === cur.robber).map((t) => t.id);
        const players = cur.players.map((p) => ({ ...p, resourceCount: p.resourceCount + payouts.filter((x) => x.player === p.id).reduce((a, x) => a + x.count, 0) }));
        const res = { ...cur.hand!.resources };
        for (const p of payouts) if (p.player === cur.me) res[p.resource] += p.count;
        s.play(
          [
            { type: 'diceRolled', player: 'p0', dice },
            { type: 'resourcesProduced', payouts, blocked, shortages: [] },
          ],
          { ...cur, dice, players, hand: { ...cur.hand!, resources: res }, diceHistory: [...cur.diceHistory, sum] },
        );
      },
    },
    {
      label: 'Bandit + steal',
      run: (s) => {
        const cur = s.view;
        const target = cur.board.tiles.find((t) => t.id !== cur.robber && owners(t.id).some((b) => b.owner === 'p2'))!;
        const players = cur.players.map((p) => (p.id === 'p2' ? { ...p, resourceCount: p.resourceCount - 1 } : p.id === 'p0' ? { ...p, resourceCount: p.resourceCount + 1 } : p));
        s.play(
          [
            { type: 'robberMoved', player: 'p0', tile: target.id },
            { type: 'stolen', thief: 'p0', victim: 'p2', resource: 'ore' },
          ],
          { ...cur, robber: target.id, players, hand: { ...cur.hand!, resources: { ...cur.hand!.resources, ore: cur.hand!.resources.ore + 1 } } },
        );
      },
    },
    {
      label: 'Monopoly',
      run: (s) => {
        const cur = s.view;
        const taken: Record<string, number> = { p1: 2, p2: 1, p3: 1 };
        s.play(
          [
            { type: 'devCardPlayed', player: 'p0', card: 'monopoly' },
            { type: 'monopoly', player: 'p0', resource: 'wool', taken, total: 4 },
          ],
          {
            ...cur,
            devCardPlayedThisTurn: true,
            hand: { ...cur.hand!, devCards: cur.hand!.devCards.filter((x) => x !== 'monopoly'), resources: { ...cur.hand!.resources, wool: cur.hand!.resources.wool + 4 } },
          },
        );
      },
    },
    {
      label: 'Buy card',
      run: (s) => {
        const cur = s.view;
        s.play([{ type: 'devCardBought', player: 'p0', card: 'roadBuilding' }], {
          ...cur,
          devDeckCount: cur.devDeckCount - 1,
          hand: { ...cur.hand!, devCardsBoughtThisTurn: [...cur.hand!.devCardsBoughtThisTurn, 'roadBuilding'] },
        });
      },
    },
    {
      label: 'Opponent trade',
      run: (s) => {
        const cur = s.view;
        s.play([{ type: 'tradeCompleted', offerId: 'x', from: 'p1', to: 'p2', give: c({ brick: 1, lumber: 1 }), get: c({ ore: 2 }) }], cur);
      },
    },
    {
      label: 'Build + road award',
      run: (s) => {
        const cur = s.view;
        const legal = openVertices(cur);
        const v = legal[0];
        const e = cur.board.vertices[v].edges[0];
        s.play(
          [
            { type: 'built', player: 'p0', piece: 'settlement', at: v, free: false },
            { type: 'longestRoad', player: 'p0', length: 7 },
          ],
          {
            ...cur,
            buildings: { ...cur.buildings, [v]: { owner: 'p0', kind: 'settlement' } },
            roads: { ...cur.roads, [e]: 'p0' },
            players: cur.players.map((p) => ({ ...p, hasLongestRoad: p.id === 'p0' })),
          },
        );
      },
    },
    {
      label: 'Your turn',
      run: (s) => s.play([{ type: 'turnStarted', player: 'p0', turn: s.view.turn + 1 }], { ...s.view, phase: 'preRoll', turn: s.view.turn + 1 }),
    },
  ];
}
