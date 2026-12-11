import WebSocket from 'ws';
import type { ClientMsg, ServerMsg } from '../src/types';

/** Real WebSocket client for integration tests. */
export class WsClient {
  ws: WebSocket;
  msgs: ServerMsg[] = [];
  raw: string[] = [];
  closed: { code: number } | null = null;
  private waiters: { pred: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void; timer: ReturnType<typeof setTimeout> }[] = [];
  static all = new Set<WsClient>();
  private opened: Promise<void>;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    WsClient.all.add(this);
    this.opened = new Promise((res, rej) => {
      this.ws.once('open', () => res());
      this.ws.once('error', rej);
    });
    this.ws.on('message', (d) => {
      const s = d.toString();
      this.raw.push(s);
      const m = JSON.parse(s) as ServerMsg;
      this.msgs.push(m);
      this.waiters = this.waiters.filter((w) => {
        if (w.pred(m)) {
          w.resolve(m);
          return false;
        }
        return true;
      });
    });
    this.ws.on('close', (code) => {
      this.closed = { code };
    });
  }

  open() {
    return this.opened;
  }

  send(m: ClientMsg | Record<string, unknown>) {
    this.ws.send(JSON.stringify(m));
  }

  /** Resolves with the next message (after now) matching `pred`. */
  next<T extends ServerMsg['t']>(t: T, pred: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true, timeoutMs = 5000) {
    return new Promise<Extract<ServerMsg, { t: T }>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${t}`)), timeoutMs);
      this.waiters.push({
        timer,
        pred: (m) => m.t === t && pred(m as Extract<ServerMsg, { t: T }>),
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as Extract<ServerMsg, { t: T }>);
        },
      });
    });
  }

  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined {
    for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i].t === t) return this.msgs[i] as Extract<ServerMsg, { t: T }>;
    return undefined;
  }

  async hello(token: string | null = null, name?: string) {
    const p = this.next('welcome');
    this.send({ t: 'hello', token, ...(name ? { name } : {}) });
    return p;
  }

  close() {
    this.ws.close();
  }

  /** Close every client and drop pending waits (avoids stray rejections after a failed test). */
  static disposeAll() {
    for (const c of WsClient.all) {
      for (const w of c.waiters) clearTimeout(w.timer);
      c.waiters = [];
      c.ws.terminate();
    }
    WsClient.all.clear();
  }
}
