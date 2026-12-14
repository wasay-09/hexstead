// Transport-agnostic message hub: sessions, room registry, dispatch.
import type { Engine } from './engine';
import { Room } from './room';
import { sendTo, type Conn, type Session } from './session';
import { DEFAULT_TIMING, type Timing } from './timing';
import type { ClientMsg, GameMode, PublicRoomSummary, ServerMsg } from './types';
import { cleanName, parseClientMsg } from './validate';
import { log, randomCode, randomId, randomToken, RateLimiter, WindowLimiter } from './util';

interface ConnState {
  session: Session | null;
  /** All messages. */
  msgLimiter: RateLimiter;
  /** Game actions. */
  actionLimiter: RateLimiter;
}

export interface HubOptions {
  engine: Engine;
  timing?: Partial<Timing>;
  /** Sessions with no socket and no room are forgotten after this long. */
  sessionTtlMs?: number;
  /** Per-connection rate limits (token buckets): burst size and refill per second. */
  messageRate?: { burst: number; perSecond: number };
  actionRate?: { burst: number; perSecond: number };
}

export class Hub {
  readonly engine: Engine;
  readonly timing: Timing;
  readonly sessions = new Map<string, Session>();
  readonly rooms = new Map<string, Room>();
  private conns = new Map<Conn, ConnState>();
  private gcHandle: ReturnType<typeof setInterval>;
  private sessionTtlMs: number;
  private messageRate: { burst: number; perSecond: number };
  private actionRate: { burst: number; perSecond: number };

  constructor(opts: HubOptions) {
    this.engine = opts.engine;
    this.timing = { ...DEFAULT_TIMING, ...opts.timing };
    this.sessionTtlMs = opts.sessionTtlMs ?? 24 * 3600_000;
    this.messageRate = opts.messageRate ?? { burst: 60, perSecond: 30 };
    this.actionRate = opts.actionRate ?? { burst: 20, perSecond: 10 };
    this.gcHandle = setInterval(() => this.gc(), 10 * 60_000);
    this.gcHandle.unref?.();
  }

  // ── transport callbacks ───────────────────────────────────────────────────

  onConnect(conn: Conn): void {
    this.conns.set(conn, {
      session: null,
      msgLimiter: new RateLimiter(this.messageRate.burst, this.messageRate.perSecond),
      actionLimiter: new RateLimiter(this.actionRate.burst, this.actionRate.perSecond),
    });
  }

  onClose(conn: Conn): void {
    const st = this.conns.get(conn);
    this.conns.delete(conn);
    const s = st?.session;
    if (!s || s.conn !== conn) return;
    s.conn = null;
    s.lastSeen = Date.now();
    const room = s.roomCode ? this.rooms.get(s.roomCode) : undefined;
    if (room) this.safe(() => room.onDisconnect(s), `disconnect in ${room.code}`);
  }

  onMessage(conn: Conn, raw: string): void {
    const st = this.conns.get(conn);
    if (!st) return;
    const send = (m: ServerMsg) => {
      try {
        conn.send(JSON.stringify(m));
      } catch {
        /* closing */
      }
    };
    if (!st.msgLimiter.take()) {
      send({ t: 'error', message: 'Too many messages, slow down' });
      return;
    }
    if (raw.length > 16 * 1024) {
      send({ t: 'error', message: 'Message too large' });
      return;
    }
    const parsed = parseClientMsg(raw);
    if (!parsed.ok) {
      if (parsed.seq !== undefined) send({ t: 'actionAck', seq: parsed.seq, ok: false, error: parsed.error });
      else send({ t: 'error', message: parsed.error });
      return;
    }
    const msg = parsed.msg;
    if (msg.t === 'hello') {
      this.safe(() => this.hello(conn, st, msg), 'hello');
      return;
    }
    const session = st.session;
    if (!session || session.conn !== conn) {
      send({ t: 'error', message: 'Send hello first' });
      return;
    }
    session.lastSeen = Date.now();
    if (msg.t === 'action' && !st.actionLimiter.take()) {
      send({ t: 'actionAck', seq: msg.seq, ok: false, error: 'Too many actions, slow down' });
      return;
    }
    const ctx = session.roomCode ? `${msg.t} in ${session.roomCode}` : msg.t;
    this.safe(() => {
      const err = this.dispatch(session, msg);
      if (err) sendTo(session, { t: 'error', message: err });
    }, ctx);
  }

  // ── handlers ──────────────────────────────────────────────────────────────

  private hello(conn: Conn, st: ConnState, msg: Extract<ClientMsg, { t: 'hello' }>): void {
    let s = msg.token ? this.sessions.get(msg.token) : undefined;
    if (!s) {
      s = {
        token: randomToken(),
        clientId: randomId(),
        name: cleanName(msg.name),
        roomCode: null,
        seatId: null,
        conn: null,
        lastSeen: Date.now(),
        chatLimiter: new WindowLimiter(this.timing.chatMax, this.timing.chatWindowMs),
      };
      this.sessions.set(s.token, s);
    } else if (msg.name !== undefined) {
      s.name = cleanName(msg.name);
    }
    // This socket previously held another session: detach it.
    if (st.session && st.session !== s && st.session.conn === conn) {
      const prev = st.session;
      prev.conn = null;
      const r = prev.roomCode ? this.rooms.get(prev.roomCode) : undefined;
      if (r) r.onDisconnect(prev);
    }
    // Last connection wins: kick the older socket of this session.
    const old = s.conn;
    if (old && old !== conn) {
      const ost = this.conns.get(old);
      if (ost) ost.session = null;
      try {
        old.send(JSON.stringify({ t: 'error', message: 'Session opened in another tab' } satisfies ServerMsg));
        old.close(4001, 'replaced');
      } catch {
        /* ignore */
      }
    }
    s.conn = conn;
    s.lastSeen = Date.now();
    st.session = s;
    sendTo(s, { t: 'welcome', token: s.token, clientId: s.clientId });
    if (s.roomCode) {
      const room = this.rooms.get(s.roomCode);
      if (room) room.onReconnect(s);
      else {
        s.roomCode = null;
        s.seatId = null;
      }
    }
  }

  private roomOf(s: Session): Room | undefined {
    return s.roomCode ? this.rooms.get(s.roomCode) : undefined;
  }

  private leaveCurrent(s: Session): void {
    const room = this.roomOf(s);
    if (room) room.remove(s);
    s.roomCode = null;
    s.seatId = null;
  }

  private newCode(): string {
    for (;;) {
      const c = randomCode(5);
      if (!this.rooms.has(c)) return c;
    }
  }

  /** Returns an error message to send back, or null. */
  private dispatch(s: Session, msg: ClientMsg): string | null {
    switch (msg.t) {
      case 'hello':
        return null;
      case 'listRooms': {
        const rooms: PublicRoomSummary[] = [];
        for (const r of this.rooms.values()) {
          if (r.status !== 'lobby' || r.settings.privateRoom || r.seats.length === 0) continue;
          rooms.push({
            code: r.code,
            hostName: r.seats.find((p) => p.id === r.hostId)?.name ?? '',
            players: r.seats.length,
            maxPlayers: r.settings.maxPlayers,
            settings: {
              mode: r.settings.mode,
              map: r.settings.map,
              victoryPoints: r.settings.victoryPoints,
              dice: r.settings.dice,
            },
          });
        }
        sendTo(s, { t: 'rooms', rooms });
        return null;
      }
      case 'createRoom': {
        const partial = msg.settings ?? {};
        let settings;
        try {
          const mode: GameMode | undefined = partial.mode === 'rush' || partial.mode === 'classic' ? partial.mode : undefined;
          settings = this.engine.validateSettings(partial, this.engine.defaultSettings(mode));
        } catch (e) {
          return e instanceof Error ? e.message : 'Invalid settings';
        }
        this.leaveCurrent(s);
        const name = cleanName(msg.name);
        s.name = name;
        const room = new Room(this.newCode(), settings, {
          engine: this.engine,
          timing: this.timing,
          deleteRoom: (code) => this.deleteRoom(code),
        });
        this.rooms.set(room.code, room);
        log('info', `room ${room.code} created`);
        return room.addPlayer(s, name);
      }
      case 'joinRoom': {
        const room = this.rooms.get(msg.code.trim().toUpperCase());
        if (!room) return 'Room not found';
        const name = cleanName(msg.name);
        if (s.roomCode === room.code && room.seatOf(s)) {
          room.onReconnect(s);
          return null;
        }
        const own = room.seats.some((p) => p.clientId === s.clientId);
        if (!own && room.status !== 'lobby') return 'Game already in progress — you can spectate';
        if (!own && room.seats.length >= room.settings.maxPlayers) return 'Room is full';
        if (s.roomCode !== room.code) this.leaveCurrent(s);
        else room.spectators.delete(s);
        s.name = name;
        return room.addPlayer(s, name);
      }
      case 'spectate': {
        const room = this.rooms.get(msg.code.trim().toUpperCase());
        if (!room) return 'Room not found';
        if (s.roomCode === room.code) {
          if (room.seatOf(s)) return 'You are already playing in this room';
          room.onReconnect(s);
          return null;
        }
        this.leaveCurrent(s);
        return room.addSpectator(s);
      }
      case 'leaveRoom': {
        this.leaveCurrent(s);
        sendTo(s, { t: 'leftRoom' });
        return null;
      }
      default:
        break;
    }
    const room = this.roomOf(s);
    if (!room) {
      if (msg.t === 'action') {
        sendTo(s, { t: 'actionAck', seq: msg.seq, ok: false, error: 'Not in a room' });
        return null;
      }
      return 'Not in a room';
    }
    switch (msg.t) {
      case 'updateSettings':
        return room.updateSettings(s, msg.settings);
      case 'setColor':
        return room.setColor(s, msg.color);
      case 'setReady':
        return room.setReady(s, msg.ready);
      case 'kick':
        return room.kick(s, msg.player);
      case 'addBot':
        return room.addBot(s, msg.level);
      case 'setBotLevel':
        return room.setBotLevel(s, msg.player, msg.level);
      case 'startGame':
        return room.startGame(s);
      case 'rematch':
        return room.rematch(s);
      case 'chat':
        return room.chatFrom(s, msg.text);
      case 'action':
        room.action(s, msg.action, msg.seq);
        return null;
    }
    return null;
  }

  deleteRoom(code: string): void {
    const room = this.rooms.get(code);
    if (!room) return;
    room.dispose();
    this.rooms.delete(code);
    log('info', `room ${code} deleted (idle)`);
  }

  private gc(): void {
    const now = Date.now();
    for (const [token, s] of this.sessions) {
      if (!s.conn && !s.roomCode && now - s.lastSeen > this.sessionTtlMs) this.sessions.delete(token);
    }
  }

  private safe(fn: () => void, ctx: string): void {
    try {
      fn();
    } catch (e) {
      log('error', `handler failed (${ctx})`, e);
    }
  }

  close(): void {
    clearInterval(this.gcHandle);
    for (const code of [...this.rooms.keys()]) this.deleteRoom(code);
  }
}
