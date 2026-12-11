import { Hub } from '../src/hub';
import type { Conn } from '../src/session';
import type { Timing } from '../src/timing';
import type { ClientMsg, ServerMsg } from '../src/types';
import { makeFakeEngine, type FakeEngine } from './fakeEngine';

process.env.HEXSTEAD_QUIET = '1';

let connIds = 1;

/** In-process client: talks to the Hub directly, no sockets. */
export class FakeClient {
  msgs: ServerMsg[] = [];
  closed: { code?: number; reason?: string } | null = null;
  conn: Conn;
  token: string | null = null;
  constructor(public hub: Hub) {
    this.conn = {
      id: connIds++,
      send: (d) => {
        if (!this.closed) this.msgs.push(JSON.parse(d));
      },
      close: (code, reason) => {
        if (this.closed) return;
        this.closed = { code, reason };
        hub.onClose(this.conn);
      },
    };
    hub.onConnect(this.conn);
  }
  send(m: ClientMsg | Record<string, unknown>) {
    this.hub.onMessage(this.conn, JSON.stringify(m));
  }
  raw(s: string) {
    this.hub.onMessage(this.conn, s);
  }
  hello(token: string | null = this.token, name?: string) {
    this.send({ t: 'hello', token, ...(name ? { name } : {}) });
    const w = this.last('welcome');
    this.token = w.token;
    return w;
  }
  drop() {
    if (this.closed) return;
    this.closed = { code: 1006 };
    this.hub.onClose(this.conn);
  }
  all<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] {
    return this.msgs.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[];
  }
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> {
    const a = this.all(t);
    if (!a.length) throw new Error(`no ${t} message; got ${this.msgs.map((m) => m.t).join(',')}`);
    return a[a.length - 1];
  }
  maybeLast<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined {
    const a = this.all(t);
    return a[a.length - 1];
  }
  room() {
    return this.last('room').room;
  }
  clear() {
    this.msgs = [];
  }
}

export function setup(timing?: Partial<Timing>): { hub: Hub; engine: FakeEngine; client: (name?: string) => FakeClient } {
  const engine = makeFakeEngine();
  const hub = new Hub({ engine, timing });
  return {
    hub,
    engine,
    client: (name?: string) => {
      const c = new FakeClient(hub);
      c.hello(null, name);
      return c;
    },
  };
}

/** Host + n-1 joined & ready players in a lobby. */
export function lobby(n: number, settings: Record<string, unknown> = {}, timing?: Partial<Timing>) {
  const env = setup(timing);
  const host = env.client('Host');
  host.send({ t: 'createRoom', name: 'Host', settings });
  const code = host.room().code;
  const others: FakeClient[] = [];
  for (let i = 1; i < n; i++) {
    const c = env.client(`P${i}`);
    c.send({ t: 'joinRoom', code, name: `P${i}` });
    c.send({ t: 'setReady', ready: true });
    others.push(c);
  }
  return { ...env, host, code, others, players: [host, ...others], room: () => env.hub.rooms.get(code)! };
}
