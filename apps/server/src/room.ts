// A room: lobby, chat, and (once started) one game with its timers.
//
// Concurrency: every handler here is synchronous and the engine is pure and
// synchronous, so on Node's single thread actions for a room are processed
// strictly one at a time (timers fire between handlers, never during one).
import { randomBytes, randomInt } from 'node:crypto';
import type { BotRng, Engine } from './engine';
import { sendTo, type Session } from './session';
import type { Timing } from './timing';
import { PLAYER_COLORS } from './types';
import type {
  Action,
  BotLevel,
  ChatMessage,
  GameEvent,
  GameSettings,
  GameState,
  PlayerColor,
  PlayerId,
  RoomInfo,
  ServerMsg,
  SystemAction,
} from './types';
import { log, randomId } from './util';

export interface Seat {
  id: PlayerId;
  name: string;
  color: PlayerColor;
  ready: boolean;
  clientId: string;
  /** null once the player left (only possible while a game is running/finished), and always for bots. */
  session: Session | null;
  /** Computer player level; null for humans. */
  bot: BotLevel | null;
}

/** Original first names for computer players. */
const BOT_NAMES = ['Juniper', 'Bramble', 'Clover', 'Hazel', 'Rowan', 'Wren', 'Fennel', 'Sorrel', 'Tamsin', 'Marigold', 'Thistle', 'Basil'];
const BOT_LEVEL_LABEL: Record<BotLevel, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

export interface RoomHost {
  engine: Engine;
  timing: Timing;
  /** Called when the room should be removed (idle). */
  deleteRoom(code: string): void;
}

interface MainTimer {
  key: string;
  /** Same waiting situation, regardless of the offline grace. */
  baseKey: string;
  kind: 'turn' | 'sub';
  /** When this timer fires (what clients see). */
  deadline: number;
  /** When the normal (non-grace) timer would fire; null when there is no timer setting (turnTimer 0). */
  normalDeadline: number | null;
  handle: ReturnType<typeof setTimeout>;
}

interface TimerSpec {
  /** Identifies the waiting situation; a new group means a fresh timer. */
  group: string;
  kind: 'turn' | 'sub';
  /** null = no timer for this situation (classic turnTimer 0) — the offline grace still applies. */
  ms: number | null;
}

interface BotTimer {
  handle: ReturnType<typeof setTimeout>;
  /** State the decision was made on, and the decision (null = fall back to the timeout default). */
  state: GameState;
  action: Action | null;
}

export type Result = string | null; // error message or null on success

export class Room {
  hostId: PlayerId = 'p0';
  settings: GameSettings;
  status: RoomInfo['status'] = 'lobby';
  seats: Seat[] = [];
  spectators = new Set<Session>();
  game: GameState | null = null;
  chat: ChatMessage[] = [];
  gameCount = 0;

  private idleHandle: ReturnType<typeof setTimeout> | null = null;
  // ── timers ──
  private main: MainTimer | null = null;
  private lastGroup = '';
  private epoch = 0;
  private turnPause: { turn: number; remaining: number } | null = null;
  private dice: {
    rolls: number;
    remaining: number;
    deadline: number | null;
    handle: ReturnType<typeof setTimeout> | null;
  } | null = null;
  private tradeTimers = new Map<string, { handle: ReturnType<typeof setTimeout> | null; deadline: number; remaining: number }>();
  /** Main timer frozen while no human player is connected (resumed with its remaining time). */
  private frozenMain: { baseKey: string; normalRemaining: number | null } | null = null;
  // ── bots ──
  private botTimers = new Map<PlayerId, BotTimer>();
  private botOfferTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private botRngs = new Map<PlayerId, BotRng>();
  private botCounts = new Map<PlayerId, { key: string; n: number }>();
  /** A bot whose decision was rejected in this exact state: don't retry until the state changes. */
  private botStuck = new Map<PlayerId, GameState>();

  constructor(
    readonly code: string,
    settings: GameSettings,
    private host: RoomHost,
  ) {
    this.settings = settings;
  }

  private get engine() {
    return this.host.engine;
  }
  private get timing() {
    return this.host.timing;
  }

  // ── membership ────────────────────────────────────────────────────────────

  /** Sessions currently in the room (connected or not). */
  members(): Session[] {
    const out: Session[] = [];
    for (const s of this.seats) if (s.session && s.session.roomCode === this.code) out.push(s.session);
    for (const s of this.spectators) out.push(s);
    return out;
  }

  seatOf(session: Session): Seat | undefined {
    return this.seats.find((s) => s.clientId === session.clientId && s.session === session);
  }

  info(): RoomInfo {
    return {
      code: this.code,
      hostId: this.hostId,
      settings: this.settings,
      players: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        color: s.color,
        isHost: s.id === this.hostId,
        ready: s.ready,
        connected: s.bot ? true : !!s.session?.conn,
        ...(s.bot ? { bot: s.bot } : {}),
      })),
      status: this.status,
      spectators: this.spectators.size,
    };
  }

  private uniqueName(name: string, except?: Seat): string {
    const taken = new Set(this.seats.filter((s) => s !== except).map((s) => s.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) {
      const n = `${name.slice(0, 17)} ${i}`;
      if (!taken.has(n.toLowerCase())) return n;
    }
  }

  private freeSeatId(): PlayerId {
    for (let i = 0; ; i++) if (!this.seats.some((s) => s.id === `p${i}`)) return `p${i}`;
  }

  private freeColor(): PlayerColor {
    return PLAYER_COLORS.find((c) => !this.seats.some((s) => s.color === c)) ?? PLAYER_COLORS[0];
  }

  /** Seat a session (create/join). */
  addPlayer(session: Session, name: string): Result {
    // Rejoining your own seat (e.g. after leaveRoom during a game).
    const own = this.seats.find((s) => s.clientId === session.clientId);
    if (own) {
      own.session = session;
      session.roomCode = this.code;
      session.seatId = own.id;
      this.spectators.delete(session);
      this.onReconnect(session);
      return null;
    }
    if (this.status !== 'lobby') return 'Game already in progress — you can spectate';
    if (this.seats.length >= this.settings.maxPlayers) return 'Room is full';
    const seat: Seat = {
      id: this.freeSeatId(),
      name: '',
      color: this.freeColor(),
      ready: false,
      clientId: session.clientId,
      session,
      bot: null,
    };
    seat.name = this.uniqueName(name);
    if (this.seats.length === 0 || !this.seats.some((s) => s.id === this.hostId)) this.hostId = seat.id;
    this.seats.push(seat);
    this.spectators.delete(session);
    session.roomCode = this.code;
    session.seatId = seat.id;
    this.systemChat(`${seat.name} joined`);
    this.touchIdle();
    this.broadcastRoom();
    sendTo(session, { t: 'chatHistory', messages: this.chat });
    return null;
  }

  addSpectator(session: Session): Result {
    this.spectators.add(session);
    session.roomCode = this.code;
    session.seatId = null;
    this.touchIdle();
    this.broadcastRoom();
    sendTo(session, { t: 'chatHistory', messages: this.chat });
    if (this.game) this.sendGame(session, []);
    return null;
  }

  // ── bots in the lobby ─────────────────────────────────────────────────────

  addBot(session: Session, level: BotLevel): Result {
    const h = this.requireHost(session);
    if (typeof h === 'string') return h;
    if (this.status !== 'lobby') return 'Bots can only be added in the lobby';
    if (this.seats.length >= this.settings.maxPlayers) return 'Room is full';
    const taken = new Set(this.seats.map((s) => s.name.replace(/ \(bot\)$/, '').toLowerCase()));
    const free = BOT_NAMES.filter((n) => !taken.has(n.toLowerCase()));
    const base = free.length ? free[randomInt(free.length)] : BOT_NAMES[randomInt(BOT_NAMES.length)];
    const seat: Seat = {
      id: this.freeSeatId(),
      name: '',
      color: this.freeColor(),
      ready: true,
      clientId: `bot:${randomId()}`,
      session: null,
      bot: level,
    };
    seat.name = this.uniqueName(`${base} (bot)`);
    this.seats.push(seat);
    this.systemChat(`${seat.name} joined (${BOT_LEVEL_LABEL[level]})`);
    this.broadcastRoom();
    return null;
  }

  setBotLevel(session: Session, target: PlayerId, level: BotLevel): Result {
    const h = this.requireHost(session);
    if (typeof h === 'string') return h;
    if (this.status !== 'lobby') return 'Bots can only be changed in the lobby';
    const seat = this.seats.find((s) => s.id === target);
    if (!seat || !seat.bot) return 'No such bot';
    if (seat.bot === level) return null;
    seat.bot = level;
    this.broadcastRoom();
    return null;
  }

  private isBot(id: PlayerId): boolean {
    return !!this.seats.find((s) => s.id === id)?.bot;
  }

  /** At least one human player seat has a live connection: only then does the game advance. */
  private humanConnected(): boolean {
    return this.seats.some((s) => !s.bot && !!s.session?.conn && s.session.roomCode === this.code);
  }

  /** Re-evaluate timers and bots after a connection change that didn't change the game. */
  private refresh(): void {
    if (!this.game || this.status !== 'playing') return;
    this.scheduleTimers();
    this.driveBots();
  }

  /** Session voluntarily leaves (or is kicked). */
  remove(session: Session, reason: 'left' | 'kicked' = 'left'): void {
    if (this.spectators.delete(session)) {
      session.roomCode = null;
      session.seatId = null;
      this.touchIdle();
      this.broadcastRoom();
      return;
    }
    const seat = this.seatOf(session);
    session.roomCode = null;
    session.seatId = null;
    if (!seat) return;
    if (this.status === 'lobby') {
      this.seats = this.seats.filter((s) => s !== seat);
    } else {
      seat.session = null;
      if (this.game && this.status === 'playing') this.system({ type: 'setConnected', player: seat.id, connected: false });
    }
    this.systemChat(reason === 'kicked' ? `${seat.name} was removed` : `${seat.name} left`);
    if (seat.id === this.hostId) this.passHost();
    this.touchIdle();
    this.broadcastRoom();
    this.refresh();
  }

  private passHost(): void {
    const next =
      this.seats.find((s) => s.id !== this.hostId && s.session?.conn) ??
      this.seats.find((s) => s.id !== this.hostId && s.session);
    if (next) {
      this.hostId = next.id;
      this.systemChat(`${next.name} is now the host`);
    }
  }

  /** A member's socket came back (or a new tab took over). Sends full snapshots. */
  onReconnect(session: Session): void {
    const seat = this.seatOf(session);
    this.touchIdle();
    this.broadcastRoom();
    let sent = false;
    if (seat && this.game && this.status === 'playing') {
      const p = this.game.players.find((pl) => pl.id === seat.id);
      // Broadcasts the updated game (incl. to this session).
      if (p && !p.connected) sent = this.system({ type: 'setConnected', player: seat.id, connected: true });
    }
    if (this.game && !sent) this.sendGame(session, []);
    sendTo(session, { t: 'chatHistory', messages: this.chat });
    this.refresh();
  }

  onDisconnect(session: Session): void {
    const seat = this.seatOf(session);
    if (seat && this.game && this.status === 'playing') {
      this.system({ type: 'setConnected', player: seat.id, connected: false });
    }
    this.touchIdle();
    this.broadcastRoom();
    this.refresh();
  }

  /** Start/stop the idle-deletion timer depending on whether anyone is connected. */
  private touchIdle(): void {
    const anyone = this.members().some((m) => m.conn);
    if (anyone) {
      if (this.idleHandle) clearTimeout(this.idleHandle);
      this.idleHandle = null;
    } else if (!this.idleHandle) {
      this.idleHandle = setTimeout(() => {
        this.idleHandle = null;
        if (!this.members().some((m) => m.conn)) this.host.deleteRoom(this.code);
      }, this.timing.emptyRoomMs);
      this.idleHandle.unref?.();
    }
  }

  /** Called by the hub when the room is deleted. */
  dispose(): void {
    if (this.idleHandle) clearTimeout(this.idleHandle);
    this.idleHandle = null;
    this.clearTimers();
    if (this.status === 'playing') this.status = 'finished';
    for (const m of this.members()) {
      if (m.roomCode === this.code) {
        m.roomCode = null;
        m.seatId = null;
      }
    }
  }

  // ── lobby actions ─────────────────────────────────────────────────────────

  private requireHost(session: Session): Seat | string {
    const seat = this.seatOf(session);
    if (!seat || seat.id !== this.hostId) return 'Only the host can do that';
    return seat;
  }

  updateSettings(session: Session, partial: Partial<GameSettings>): Result {
    const h = this.requireHost(session);
    if (typeof h === 'string') return h;
    if (this.status !== 'lobby') return 'Settings can only change in the lobby';
    let next: GameSettings;
    try {
      next = this.engine.validateSettings(partial, this.settings);
    } catch (e) {
      return e instanceof Error ? e.message : 'Invalid settings';
    }
    if (next.maxPlayers < this.seats.length) return `There are already ${this.seats.length} players in the room`;
    this.settings = next;
    // Changing the rules un-readies everyone so nobody starts on settings they didn't see.
    for (const s of this.seats) s.ready = !!s.bot;
    this.broadcastRoom();
    return null;
  }

  setColor(session: Session, color: PlayerColor): Result {
    const seat = this.seatOf(session);
    if (!seat) return 'You are not seated';
    if (this.status !== 'lobby') return 'Colors can only change in the lobby';
    if (seat.color === color) return null;
    if (this.seats.some((s) => s !== seat && s.color === color)) return 'That color is taken';
    seat.color = color;
    this.broadcastRoom();
    return null;
  }

  setReady(session: Session, ready: boolean): Result {
    const seat = this.seatOf(session);
    if (!seat) return 'You are not seated';
    if (this.status !== 'lobby') return 'Not in the lobby';
    seat.ready = ready;
    this.broadcastRoom();
    return null;
  }

  kick(session: Session, target: PlayerId): Result {
    const h = this.requireHost(session);
    if (typeof h === 'string') return h;
    if (this.status !== 'lobby') return 'Players can only be removed in the lobby';
    if (target === h.id) return 'You cannot kick yourself';
    const seat = this.seats.find((s) => s.id === target);
    if (!seat) return 'No such player';
    const victim = seat.session;
    if (victim) {
      this.remove(victim, 'kicked');
      sendTo(victim, { t: 'error', message: 'You were removed from the room by the host' });
      sendTo(victim, { t: 'leftRoom' });
    } else {
      this.seats = this.seats.filter((s) => s !== seat);
      this.broadcastRoom();
    }
    return null;
  }

  startGame(session: Session): Result {
    const h = this.requireHost(session);
    if (typeof h === 'string') return h;
    if (this.status !== 'lobby') return 'The game has already started';
    if (this.seats.length < 2) return 'Need at least 2 players';
    if (this.seats.length > this.settings.maxPlayers) return 'Too many players for these settings';
    const notReady = this.seats.filter((s) => s.id !== this.hostId && !s.ready);
    if (notReady.length) return `Waiting for ${notReady.map((s) => s.name).join(', ')} to be ready`;
    let state: GameState;
    try {
      state = this.engine.createGame({
        id: `${this.code}-${++this.gameCount}`,
        seed: randomBytes(32).toString('hex'), // 256-bit key for the engine's ChaCha20 RNG
        settings: this.settings,
        players: this.seats.map((s) => ({ id: s.id, name: s.name, color: s.color })),
      });
      for (const s of this.seats) {
        if (!s.bot && !s.session?.conn) {
          const r = this.engine.applySystem(state, { type: 'setConnected', player: s.id, connected: false });
          if (r.ok) state = r.state;
        }
      }
    } catch (e) {
      log('error', `room ${this.code}: createGame failed`, e);
      return 'Could not start the game';
    }
    this.resetTimerState();
    this.game = state;
    this.status = 'playing';
    this.systemChat('The game has started');
    this.broadcastRoom();
    this.afterChange([{ type: 'gameStarted' }]);
    return null;
  }

  rematch(session: Session): Result {
    const h = this.requireHost(session);
    if (typeof h === 'string') return h;
    if (this.status !== 'finished') return 'The game is not over yet';
    this.clearTimers();
    this.game = null;
    this.status = 'lobby';
    this.seats = this.seats.filter((s) => s.bot || (s.session && s.session.roomCode === this.code));
    for (const s of this.seats) s.ready = !!s.bot;
    const firstHuman = this.seats.find((s) => !s.bot);
    if (!this.seats.some((s) => s.id === this.hostId && !s.bot) && firstHuman) this.hostId = firstHuman.id;
    this.systemChat('Back to the lobby for a rematch');
    this.broadcastRoom();
    return null;
  }

  // ── chat ──────────────────────────────────────────────────────────────────

  chatFrom(session: Session, text: string): Result {
    const clean = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 300);
    if (!clean) return 'Empty message';
    if (!session.chatLimiter.take()) return 'You are sending messages too fast';
    const seat = this.seatOf(session);
    this.pushChat({
      id: randomId(),
      from: seat ? seat.id : `spectator:${session.clientId}`,
      name: seat ? seat.name : session.name,
      text: clean,
      at: Date.now(),
    });
    return null;
  }

  systemChat(text: string): void {
    this.pushChat({ id: randomId(), from: 'system', name: 'system', text, at: Date.now() });
  }

  private pushChat(m: ChatMessage): void {
    this.chat.push(m);
    if (this.chat.length > this.timing.chatHistory) this.chat.splice(0, this.chat.length - this.timing.chatHistory);
    this.broadcast({ t: 'chat', message: m });
  }

  // ── game loop ─────────────────────────────────────────────────────────────

  action(session: Session, action: Action, seq: number): void {
    const reply = (ok: boolean, error?: string) =>
      sendTo(session, error ? { t: 'actionAck', seq, ok, error } : { t: 'actionAck', seq, ok });
    const seat = this.seatOf(session);
    if (!this.game || this.status !== 'playing') return reply(false, 'No game in progress');
    if (!seat || !this.game.players.some((p) => p.id === seat.id)) return reply(false, 'Spectators cannot act');
    let r;
    try {
      r = this.engine.applyAction(this.game, seat.id, action);
    } catch (e) {
      log('error', `room ${this.code}: applyAction threw for ${action.type}`, e);
      return reply(false, 'Internal error');
    }
    reply(r.ok, r.ok ? undefined : (r.error ?? 'Illegal action'));
    if (!r.ok) return;
    this.game = r.state;
    this.afterChange(r.events);
  }

  /** Apply a system action and broadcast the result. */
  private system(a: SystemAction): boolean {
    if (!this.game) return false;
    try {
      const r = this.engine.applySystem(this.game, a);
      if (!r.ok) {
        log('warn', `room ${this.code}: system ${a.type} rejected: ${r.error}`);
        return false;
      }
      this.game = r.state;
      this.afterChange(r.events);
      return true;
    } catch (e) {
      log('error', `room ${this.code}: applySystem ${a.type} threw`, e);
      return false;
    }
  }

  /** After every state change: rush vote check, game over, timers, broadcast. */
  private afterChange(events: GameEvent[]): void {
    const g0 = this.game;
    if (!g0) return;
    const all = [...events];
    const voted = this.maybeVoteRoll();
    if (voted) all.push(...voted);
    const g = this.game!;
    let statusChanged = false;
    if (g.phase === 'gameOver' && this.status === 'playing') {
      this.status = 'finished';
      statusChanged = true;
      this.clearTimers();
      const w = g.players.find((p) => p.id === g.winner);
      if (w) this.systemChat(`${w.name} wins!`);
    } else if (this.status === 'playing') {
      this.scheduleTimers();
    }
    this.broadcastGame(all);
    if (statusChanged) this.broadcastRoom();
    this.driveBots();
  }

  /** Rush: roll immediately when every connected player has voted (if the engine didn't already). */
  private maybeVoteRoll(): GameEvent[] | null {
    const g = this.game;
    if (!g || g.settings.mode !== 'rush' || g.phase !== 'rush' || !g.rush) return null;
    if (!g.rush.votes.length || this.rushBlocked(g)) return null;
    const connected = g.players.filter((p) => p.connected).map((p) => p.id);
    if (!connected.length || !connected.every((id) => g.rush!.votes.includes(id))) return null;
    try {
      const r = this.engine.applySystem(g, { type: 'rushRoll' });
      if (!r.ok) return null;
      this.game = r.state;
      return r.events;
    } catch (e) {
      log('error', `room ${this.code}: rushRoll (vote) threw`, e);
      return null;
    }
  }

  private viewerFor(session: Session): PlayerId | null {
    const seat = this.seatOf(session);
    if (!seat || !this.game?.players.some((p) => p.id === seat.id)) return null;
    return seat.id;
  }

  private sendGame(session: Session, events: GameEvent[]): void {
    if (!this.game || !session.conn) return;
    const viewer = this.viewerFor(session);
    try {
      if (events.length) {
        sendTo(session, { t: 'events', events: events.map((e) => this.engine.redactEvent(e, viewer)) });
      }
      const view = this.engine.playerView(this.game, viewer);
      view.deadline = this.deadline();
      sendTo(session, { t: 'game', view });
    } catch (e) {
      log('error', `room ${this.code}: building view failed`, e);
    }
  }

  private broadcastGame(events: GameEvent[]): void {
    for (const m of this.members()) this.sendGame(m, events);
  }

  broadcastRoom(): void {
    const room = this.info();
    for (const m of this.members()) sendTo(m, { t: 'room', room, you: this.seatOf(m)?.id ?? null });
  }

  private broadcast(msg: ServerMsg): void {
    for (const m of this.members()) sendTo(m, msg);
  }

  // ── timers (rules §7) ─────────────────────────────────────────────────────

  /** Unix ms of the timer shown to players, or null. */
  deadline(): number | null {
    if (this.main) return this.main.deadline;
    if (this.dice?.deadline != null) return this.dice.deadline;
    return null;
  }

  private rushBlocked(g: GameState): boolean {
    return Object.values(g.pendingDiscards ?? {}).some((n) => n > 0) || !!g.rush?.robber;
  }

  /** What the game is waiting on and for how long (null = not waiting on anyone). */
  private timerSpec(g: GameState): TimerSpec | null {
    const sec = this.timing.secondMs;
    if (g.phase === 'gameOver') return null;
    if (g.settings.mode === 'rush') {
      if (g.phase === 'setup') {
        return { group: `setup:${g.setup?.round}:${g.currentPlayer}`, kind: 'sub', ms: this.timing.rushSetupMs };
      }
      if (Object.values(g.pendingDiscards ?? {}).some((n) => n > 0)) {
        return { group: 'discard', kind: 'sub', ms: this.timing.rushDiscardMs };
      }
      if (g.rush?.robber) return { group: `robber:${g.rush.robber.player}`, kind: 'sub', ms: this.timing.rushRobberMs };
      return null;
    }
    const T = g.settings.turnTimer * sec;
    const timed = T > 0;
    const sub = timed ? Math.max(this.timing.minSubMs, T / 2) : null;
    switch (g.phase) {
      case 'setup':
        return { group: `setup:${g.setup?.round}:${g.currentPlayer}`, kind: 'sub', ms: timed ? T : null };
      case 'preRoll':
      case 'main':
        return { group: `turn:${g.turn}`, kind: 'turn', ms: timed ? T : null };
      case 'discard':
        return { group: 'discard', kind: 'sub', ms: sub };
      case 'moveRobber':
      case 'steal':
        return { group: 'robber', kind: 'sub', ms: sub };
      case 'roadBuilding':
        return { group: 'roadBuilding', kind: 'sub', ms: sub };
      case 'specialBuild':
        return { group: `specialBuild:${g.specialBuilder}:${g.turn}`, kind: 'sub', ms: sub };
      default:
        return null;
    }
  }

  /** Players the timer is running for (in Rush: only discard owers / the robber mover). */
  private waitingOn(g: GameState): PlayerId[] {
    let actors: PlayerId[];
    try {
      actors = this.engine.pendingActors(g);
    } catch (e) {
      log('error', `room ${this.code}: pendingActors threw`, e);
      return [];
    }
    if (g.settings.mode === 'rush' && g.phase === 'rush') {
      const owing = Object.entries(g.pendingDiscards ?? {})
        .filter(([, n]) => n > 0)
        .map(([p]) => p);
      if (owing.length) return owing;
      return g.rush?.robber ? [g.rush.robber.player] : [];
    }
    return actors;
  }

  /** Everyone the game waits on is a disconnected human: auto-play them after the short grace. */
  private waitingOnOfflineOnly(g: GameState): boolean {
    const w = this.waitingOn(g);
    return w.length > 0 && w.every((id) => !this.isBot(id) && g.players.find((p) => p.id === id)?.connected === false);
  }

  private scheduleTimers(): void {
    const g = this.game;
    if (!g || this.status !== 'playing') return this.clearTimers();
    const now = Date.now();
    const live = this.humanConnected();

    // Main timer (turn / setup / discard / robber / ...).
    const spec = this.timerSpec(g);
    const group = spec?.group ?? '';
    if (group !== this.lastGroup) {
      this.epoch++;
      this.lastGroup = group;
    }
    const offline = !!spec && live && this.waitingOnOfflineOnly(g);
    if (!live) {
      // Nobody to play for: freeze the clock, resume it with the same remaining time later.
      if (this.main) {
        const m = this.main;
        this.frozenMain = {
          baseKey: m.baseKey,
          normalRemaining: m.normalDeadline === null ? null : Math.max(0, m.normalDeadline - now),
        };
        this.clearMain();
      }
    } else if (!spec || (spec.ms === null && !offline)) {
      this.pauseTurn(now);
      this.clearMain();
      this.frozenMain = null;
    } else {
      const baseKey = `${spec.group}#${this.epoch}`;
      const key = offline ? `${baseKey}:offline` : baseKey;
      if (!this.main || this.main.key !== key) {
        let normal: number | null;
        if (this.frozenMain?.baseKey === baseKey) {
          normal = this.frozenMain.normalRemaining;
        } else if (this.main?.baseKey === baseKey) {
          // Same wait, someone went offline / came back: the normal clock keeps running.
          normal = this.main.normalDeadline === null ? null : Math.max(0, this.main.normalDeadline - now);
        } else {
          if (spec.kind !== 'turn') this.pauseTurn(now);
          normal = spec.ms;
          if (spec.kind === 'turn' && normal !== null && this.turnPause && this.turnPause.turn === g.turn) normal = this.turnPause.remaining;
          if (spec.kind === 'turn') this.turnPause = null;
        }
        this.frozenMain = null;
        const ms = offline ? Math.min(normal ?? Infinity, this.timing.offlineGraceMs) : normal!;
        this.clearMain();
        const handle = setTimeout(() => this.safe(() => this.fireMain(key)), ms);
        this.main = { key, baseKey, kind: spec.kind, deadline: now + ms, normalDeadline: normal === null ? null : now + normal, handle };
      }
    }

    // Rush dice timer: every rushDiceInterval s, paused while a discard/robber is pending (or nobody plays).
    if (g.settings.mode === 'rush' && g.phase === 'rush' && g.rush) {
      const interval = g.settings.rushDiceInterval * this.timing.secondMs;
      if (!this.dice || this.dice.rolls !== g.rush.rolls) {
        this.clearDice();
        this.dice = { rolls: g.rush.rolls, remaining: interval, deadline: null, handle: null };
      }
      const d = this.dice;
      if (this.rushBlocked(g) || !live) {
        if (d.handle) {
          clearTimeout(d.handle);
          d.handle = null;
          d.remaining = Math.max(0, (d.deadline ?? now) - now);
          d.deadline = null;
        }
      } else if (!d.handle) {
        d.deadline = now + d.remaining;
        d.handle = setTimeout(() => this.safe(() => this.fireDice(d.rolls)), d.remaining);
      }
    } else {
      this.clearDice();
    }

    // Rush trade offers expire (paused while nobody plays).
    const open = new Set(g.settings.mode === 'rush' ? (g.trades ?? []).map((t) => t.id) : []);
    for (const [id, t] of this.tradeTimers) {
      if (!open.has(id)) {
        if (t.handle) clearTimeout(t.handle);
        this.tradeTimers.delete(id);
      }
    }
    for (const id of open) {
      let t = this.tradeTimers.get(id);
      if (!t) {
        t = { handle: null, deadline: 0, remaining: this.timing.tradeExpiryMs };
        this.tradeTimers.set(id, t);
      }
      if (!live) {
        if (t.handle) {
          clearTimeout(t.handle);
          t.handle = null;
          t.remaining = Math.max(0, t.deadline - now);
        }
      } else if (!t.handle) {
        t.deadline = now + t.remaining;
        t.handle = setTimeout(
          () =>
            this.safe(() => {
              this.tradeTimers.delete(id);
              if (this.game?.trades.some((o) => o.id === id)) this.system({ type: 'expireTrade', offerId: id });
            }),
          t.remaining,
        );
      }
    }

    // Bot offers nobody took are withdrawn after a few seconds.
    const botOffers = new Set(live ? (g.trades ?? []).filter((t) => this.isBot(t.from)).map((t) => t.id) : []);
    for (const [id, h] of this.botOfferTimers) {
      if (!botOffers.has(id)) {
        clearTimeout(h);
        this.botOfferTimers.delete(id);
      }
    }
    for (const id of botOffers) if (!this.botOfferTimers.has(id)) this.armBotOfferTimer(id);
  }

  private armBotOfferTimer(id: string): void {
    this.botOfferTimers.set(
      id,
      setTimeout(
        () =>
          this.safe(() => {
            this.botOfferTimers.delete(id);
            const g = this.game;
            const offer = g?.trades.find((o) => o.id === id);
            if (!g || !offer || this.status !== 'playing') return;
            // Rush: offers can't be withdrawn while a discard / your own robber move is pending.
            const locked =
              g.settings.mode === 'rush' &&
              (Object.values(g.pendingDiscards ?? {}).some((n) => n > 0) || g.rush?.robber?.player === offer.from);
            if (locked) this.armBotOfferTimer(id);
            else this.applyFor(offer.from, { type: 'cancelTrade', offerId: id });
          }),
        this.timing.botOfferMs,
      ),
    );
  }

  private isPending(g: GameState, p: PlayerId): boolean {
    if (g.settings.mode === 'rush' && g.phase === 'rush') {
      return (g.pendingDiscards?.[p] ?? 0) > 0 || g.rush?.robber?.player === p;
    }
    return this.engine.pendingActors(g).includes(p);
  }

  private pauseTurn(now: number): void {
    if (this.main?.kind === 'turn' && this.game && this.main.normalDeadline !== null) {
      this.turnPause = { turn: this.game.turn, remaining: Math.max(0, this.main.normalDeadline - now) };
    }
  }

  private fireMain(key: string): void {
    if (!this.game || this.status !== 'playing' || this.main?.key !== key) return;
    const fired = this.main;
    this.main = null;
    let state = this.game;
    if (fired.kind === 'turn') this.turnPause = { turn: state.turn, remaining: 0 };
    const startGroup = this.timerSpec(state)?.group;
    const events: GameEvent[] = [];
    const actors = this.waitingOn(state);
    for (const p of actors) {
      for (let i = 0; i < this.timing.maxAutoSteps; i++) {
        if (this.timerSpec(state)?.group !== startGroup) break;
        let a: Action | null;
        try {
          if (!this.isPending(state, p)) break;
          a = this.engine.autoAction(state, p);
        } catch (e) {
          log('error', `room ${this.code}: autoAction threw`, e);
          break;
        }
        if (!a) break;
        let r;
        try {
          r = this.engine.applyAction(state, p, a);
        } catch (e) {
          log('error', `room ${this.code}: applyAction (auto ${a.type}) threw`, e);
          break;
        }
        if (!r.ok) {
          log('warn', `room ${this.code}: auto ${a.type} for ${p} rejected: ${r.error}`);
          break;
        }
        state = r.state;
        events.push({ type: 'autoAction', player: p, action: a.type }, ...r.events);
        if (state.phase === 'gameOver') break;
      }
      if (state.phase === 'gameOver') break;
    }
    this.game = state;
    this.afterChange(events);
  }

  private fireDice(rolls: number): void {
    const g = this.game;
    if (!g || this.status !== 'playing' || !this.dice || this.dice.rolls !== rolls) return;
    this.dice.handle = null;
    this.dice.deadline = null;
    if (!this.system({ type: 'rushRoll' })) {
      // Rejected (e.g. blocked): restart the interval.
      if (this.dice) this.dice.remaining = g.settings.rushDiceInterval * this.timing.secondMs;
      this.scheduleTimers();
    }
  }

  // ── bot driver ────────────────────────────────────────────────────────────

  /** Apply an action for a seat through the normal path (events + broadcast). Returns success. */
  private applyFor(player: PlayerId, a: Action, auto = false): boolean {
    const g = this.game;
    if (!g || this.status !== 'playing') return false;
    let r;
    try {
      r = this.engine.applyAction(g, player, a);
    } catch (e) {
      log('error', `room ${this.code}: applyAction (${player} ${a.type}) threw`, e);
      return false;
    }
    if (!r.ok) {
      log('warn', `room ${this.code}: ${a.type} for ${player} rejected: ${r.error}`);
      return false;
    }
    this.game = r.state;
    this.afterChange(auto ? [{ type: 'autoAction', player, action: a.type }, ...r.events] : r.events);
    return true;
  }

  private botDecide(g: GameState, seat: Seat): Action | null {
    let rng = this.botRngs.get(seat.id);
    if (!rng) {
      rng = this.engine.createBotRng(randomBytes(32).toString('hex'));
      this.botRngs.set(seat.id, rng);
    }
    const view = this.engine.playerView(g, seat.id);
    return this.engine.botAction(view, seat.bot!, rng);
  }

  /** The game waits on this bot but it has nothing to do (and no offer of its own pending): use the default. */
  private botNeedsFallback(g: GameState, id: PlayerId): boolean {
    if (!this.waitingOn(g).includes(id)) return false;
    return !g.trades.some((t) => t.from === id);
  }

  private botTurnKey(g: GameState): string {
    return g.settings.mode === 'rush' && g.rush ? `r${g.rush.rolls}` : `t${g.turn}`;
  }

  private botDelay(a: Action | null): number {
    const [lo, hi] =
      a?.type === 'discard' ? this.timing.botQuickMs : a?.type === 'respondTrade' ? this.timing.botReplyMs : this.timing.botThinkMs;
    return lo + Math.random() * Math.max(0, hi - lo);
  }

  /** Schedule a think timeout for every bot that has something to do. Runs after every change. */
  private driveBots(): void {
    const g = this.game;
    if (!g || this.status !== 'playing' || g.phase === 'gameOver' || !this.humanConnected()) {
      this.clearBotTimers();
      return;
    }
    for (const seat of this.seats) {
      if (!seat.bot || this.botTimers.has(seat.id) || !g.players.some((p) => p.id === seat.id)) continue;
      if (this.botStuck.get(seat.id) === g) continue;
      let a: Action | null;
      try {
        a = this.botDecide(g, seat);
      } catch (e) {
        log('error', `room ${this.code}: botAction threw for ${seat.id}`, e);
        a = null;
      }
      if (!a && !this.botNeedsFallback(g, seat.id)) continue;
      const handle = setTimeout(() => this.safe(() => this.botFire(seat.id)), this.botDelay(a));
      this.botTimers.set(seat.id, { handle, state: g, action: a });
    }
  }

  private botFire(id: PlayerId): void {
    const t = this.botTimers.get(id);
    this.botTimers.delete(id);
    const g = this.game;
    const seat = this.seats.find((s) => s.id === id);
    if (!t || !g || !seat?.bot || this.status !== 'playing' || !this.humanConnected()) return;
    let a: Action | null = t.action;
    if (t.state !== g) {
      // The game moved on while we were thinking: decide again on the current state.
      try {
        a = this.botDecide(g, seat);
      } catch (e) {
        log('error', `room ${this.code}: botAction threw for ${id}`, e);
        a = null;
      }
    }
    const key = this.botTurnKey(g);
    const c = this.botCounts.get(id);
    const n = c && c.key === key ? c.n : 0;
    if (a && n >= this.timing.maxBotActions) {
      log('warn', `room ${this.code}: bot ${id} hit the action cap`);
      a = null;
    }
    if (!a) {
      if (this.botNeedsFallback(g, id) || (n >= this.timing.maxBotActions && this.waitingOn(g).includes(id))) this.botFallback(id);
      else this.driveBots();
      return;
    }
    this.botCounts.set(id, { key, n: n + 1 });
    if (!this.applyFor(id, a)) {
      this.botFallback(id);
    }
  }

  /** A bot couldn't decide or was refused: withdraw its offers and play the timeout default so it never stalls. */
  private botFallback(id: PlayerId): void {
    const g0 = this.game;
    if (!g0 || this.status !== 'playing') return;
    for (const o of g0.trades.filter((t) => t.from === id)) this.applyFor(id, { type: 'cancelTrade', offerId: o.id });
    const g = this.game!;
    let a: Action | null = null;
    try {
      a = this.engine.autoAction(g, id);
    } catch (e) {
      log('error', `room ${this.code}: autoAction threw`, e);
    }
    const cur = g.players[g.currentPlayer]?.id;
    if (!a && ((g.phase === 'main' && cur === id) || (g.phase === 'specialBuild' && g.specialBuilder === id))) a = { type: 'endTurn' };
    if (a && this.applyFor(id, a, true)) return;
    // Nothing worked: don't retry until the game changes (timers still cover it).
    this.botStuck.set(id, this.game!);
    this.driveBots();
  }

  private clearBotTimers(): void {
    for (const t of this.botTimers.values()) clearTimeout(t.handle);
    this.botTimers.clear();
  }

  private safe(fn: () => void): void {
    try {
      fn();
    } catch (e) {
      log('error', `room ${this.code}: timer handler threw`, e);
    }
  }

  private clearMain(): void {
    if (this.main) clearTimeout(this.main.handle);
    this.main = null;
  }

  private clearDice(): void {
    if (this.dice?.handle) clearTimeout(this.dice.handle);
    this.dice = null;
  }

  private resetTimerState(): void {
    this.clearTimers();
    this.lastGroup = '';
    this.epoch = 0;
    this.turnPause = null;
    this.frozenMain = null;
    this.botCounts.clear();
    this.botStuck.clear();
  }

  clearTimers(): void {
    this.clearMain();
    this.clearDice();
    for (const t of this.tradeTimers.values()) if (t.handle) clearTimeout(t.handle);
    this.tradeTimers.clear();
    for (const h of this.botOfferTimers.values()) clearTimeout(h);
    this.botOfferTimers.clear();
    this.clearBotTimers();
  }
}
