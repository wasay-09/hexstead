// HTTP + WebSocket front end. The Hub does all the work.
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Engine } from './engine';
import { Hub, type HubOptions } from './hub';
import type { Conn } from './session';
import { staticHandler } from './static';
import type { Timing } from './timing';
import { log } from './util';

export const MAX_MESSAGE_BYTES = 16 * 1024;

export interface ServerOptions {
  engine: Engine;
  timing?: Partial<Timing>;
  /** Directory of the built web client; defaults to apps/web/dist. null disables. */
  staticDir?: string | null;
  heartbeatMs?: number;
  messageRate?: HubOptions['messageRate'];
  actionRate?: HubOptions['actionRate'];
}

export interface RunningServer {
  hub: Hub;
  http: Server;
  wss: WebSocketServer;
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

const DEFAULT_STATIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

export function createServer(opts: ServerOptions): RunningServer {
  const hub = new Hub({
    engine: opts.engine,
    timing: opts.timing,
    messageRate: opts.messageRate,
    actionRate: opts.actionRate,
  });
  const serveStatic = opts.staticDir === null ? null : staticHandler(opts.staticDir ?? DEFAULT_STATIC);
  if (serveStatic) log('info', `serving static files from ${opts.staticDir ?? DEFAULT_STATIC}`);

  const http = createHttpServer((req, res) => {
    try {
      const url = req.url ?? '/';
      if (url === '/health' || url.startsWith('/health?')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, rooms: hub.rooms.size, sessions: hub.sessions.size, uptime: process.uptime() }));
        return;
      }
      if (serveStatic && serveStatic(req, res)) return;
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    } catch (e) {
      log('error', 'http handler failed', e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  http.on('upgrade', (req, socket, head) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  let nextId = 1;
  const alive = new WeakMap<WebSocket, boolean>();
  wss.on('connection', (ws: WebSocket) => {
    const conn: Conn = {
      id: nextId++,
      send: (data) => {
        if (ws.readyState === ws.OPEN) ws.send(data);
      },
      close: (code, reason) => ws.close(code, reason),
    };
    alive.set(ws, true);
    hub.onConnect(conn);
    ws.on('pong', () => alive.set(ws, true));
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        conn.send(JSON.stringify({ t: 'error', message: 'Binary frames are not supported' }));
        return;
      }
      hub.onMessage(conn, data.toString());
    });
    ws.on('close', () => hub.onClose(conn));
    // ws emits 'error' e.g. for oversized frames (then closes with 1009).
    ws.on('error', (e) => log('warn', `socket ${conn.id} error: ${e.message}`));
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      try {
        ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, opts.heartbeatMs ?? 30_000);
  heartbeat.unref?.();

  return {
    hub,
    http,
    wss,
    listen(port, host) {
      return new Promise((resolve, reject) => {
        http.once('error', reject);
        http.listen(port, host, () => resolve((http.address() as AddressInfo).port));
      });
    },
    async close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      hub.close();
      await new Promise<void>((r) => wss.close(() => r()));
      await new Promise<void>((r) => http.close(() => r()));
    },
  };
}
