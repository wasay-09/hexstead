// One WebSocket for the whole app: auto-reconnect with backoff, `hello` first,
// queue while disconnected, and a tiny external store for React.
import { useSyncExternalStore } from 'react';
import type {
  Action,
  ActionType,
  BotLevel,
  ChatMessage,
  ClientMsg,
  GameEvent,
  GameSettings,
  GameView,
  PlayerColor,
  PlayerId,
  PublicRoomSummary,
  RoomInfo,
  ServerMsg,
} from '../game/types';
import { storage } from '../lib/storage';
import { toast } from '../ui/toast';

export type ConnStatus = 'idle' | 'connecting' | 'open' | 'reconnecting';

export interface NetState {
  status: ConnStatus;
  clientId: string | null;
  room: RoomInfo | null;
  you: PlayerId | null;
  rooms: PublicRoomSummary[] | null;
  view: GameView | null;
  chat: ChatMessage[];
  pending: Record<number, ActionType>;
  /** Bumps when the server says we left/kicked. */
  leftAt: number;
}

export type FeedItem = { kind: 'events'; events: GameEvent[] } | { kind: 'view'; view: GameView };

class NetClient {
  private ws: WebSocket | null = null;
  private queue: ClientMsg[] = [];
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 1;
  private listeners = new Set<() => void>();
  private feedListeners = new Set<(item: FeedItem) => void>();
  private feedBuffer: FeedItem[] = [];
  state: NetState = { status: 'idle', clientId: null, room: null, you: null, rooms: null, view: null, chat: [], pending: {}, leftAt: 0 };

  private set(patch: Partial<NetState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  /** Ordered events + snapshots for the animation director. */
  onFeed(l: (item: FeedItem) => void) {
    this.feedListeners.add(l);
    // replay what arrived before the game screen mounted (just the latest view)
    const lastView = [...this.feedBuffer].reverse().find((i) => i.kind === 'view');
    if (lastView) l(lastView);
    return () => {
      this.feedListeners.delete(l);
    };
  }
  private feed(item: FeedItem) {
    this.feedBuffer.push(item);
    if (this.feedBuffer.length > 8) this.feedBuffer.shift();
    this.feedListeners.forEach((l) => l(item));
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/ws`;
    this.set({ status: this.attempt === 0 ? 'connecting' : 'reconnecting' });
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      const hello: ClientMsg = { t: 'hello', token: storage.token(), name: storage.name() || undefined };
      ws.send(JSON.stringify(hello));
      const q = this.queue;
      this.queue = [];
      for (const m of q) ws.send(JSON.stringify(m));
      this.set({ status: 'open' });
    };
    ws.onmessage = (e) => {
      let msg: ServerMsg;
      try {
        msg = JSON.parse(typeof e.data === 'string' ? e.data : '');
      } catch {
        return;
      }
      this.handle(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      // actions in flight are lost with the socket
      this.set({ status: 'reconnecting', pending: {} });
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  private scheduleReconnect() {
    const base = Math.min(8000, 400 * 2 ** this.attempt);
    const delay = base * (0.75 + Math.random() * 0.5);
    this.attempt++;
    this.timer = setTimeout(() => this.connect(), delay);
  }

  private handle(msg: ServerMsg) {
    switch (msg.t) {
      case 'welcome':
        storage.setToken(msg.token);
        this.set({ clientId: msg.clientId });
        break;
      case 'error':
        toast.error(msg.message);
        if (msg.seq != null) this.clearPending(msg.seq);
        break;
      case 'rooms':
        this.set({ rooms: msg.rooms });
        break;
      case 'room':
        this.set({ room: msg.room, you: msg.you, ...(msg.room.status === 'lobby' ? { view: null } : {}) });
        if (msg.room.status === 'lobby') this.feedBuffer = [];
        break;
      case 'leftRoom':
        this.feedBuffer = [];
        this.set({ room: null, you: null, view: null, chat: [], leftAt: Date.now() });
        break;
      case 'game':
        this.set({ view: msg.view });
        this.feed({ kind: 'view', view: msg.view });
        break;
      case 'events':
        this.feed({ kind: 'events', events: msg.events });
        break;
      case 'actionAck':
        if (!msg.ok && msg.error) toast.error(msg.error);
        this.clearPending(msg.seq);
        break;
      case 'chat':
        this.set({ chat: [...this.state.chat, msg.message].slice(-200) });
        break;
      case 'chatHistory':
        this.set({ chat: msg.messages.slice(-200) });
        break;
    }
  }

  private clearPending(seq: number) {
    if (!(seq in this.state.pending)) return;
    const p = { ...this.state.pending };
    delete p[seq];
    this.set({ pending: p });
  }

  send(msg: ClientMsg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else {
      this.queue.push(msg);
      this.connect();
    }
  }

  act(action: Action): number {
    const seq = this.seq++;
    this.set({ pending: { ...this.state.pending, [seq]: action.type } });
    this.send({ t: 'action', action, seq });
    // never leave a button spinning forever
    setTimeout(() => this.clearPending(seq), 8000);
    return seq;
  }

  createRoom(name: string, settings?: Partial<GameSettings>) {
    storage.setName(name);
    this.send({ t: 'createRoom', name, settings });
  }
  joinRoom(code: string, name: string) {
    storage.setName(name);
    this.send({ t: 'joinRoom', code: code.toUpperCase(), name });
  }
  spectate(code: string) {
    this.send({ t: 'spectate', code: code.toUpperCase() });
  }
  leaveRoom() {
    this.send({ t: 'leaveRoom' });
    this.feedBuffer = [];
    this.set({ room: null, you: null, view: null, chat: [] });
  }
  listRooms() {
    this.send({ t: 'listRooms' });
  }
  updateSettings(settings: Partial<GameSettings>) {
    this.send({ t: 'updateSettings', settings });
  }
  setColor(color: PlayerColor) {
    this.send({ t: 'setColor', color });
  }
  setReady(ready: boolean) {
    this.send({ t: 'setReady', ready });
  }
  kick(player: PlayerId) {
    this.send({ t: 'kick', player });
  }
  addBot(level: BotLevel) {
    this.send({ t: 'addBot', level });
  }
  setBotLevel(player: PlayerId, level: BotLevel) {
    this.send({ t: 'setBotLevel', player, level });
  }
  startGame() {
    this.send({ t: 'startGame' });
  }
  chat(text: string) {
    const t = text.trim();
    if (t) this.send({ t: 'chat', text: t.slice(0, 300) });
  }
  rematch() {
    this.send({ t: 'rematch' });
  }
}

export const net = new NetClient();

export function useNet<T>(sel: (s: NetState) => T): T {
  return useSyncExternalStore(
    net.subscribe,
    () => sel(net.state),
    () => sel(net.state),
  );
}
