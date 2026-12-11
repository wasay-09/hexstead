import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type RunningServer } from '../src/server';
import { makeFakeEngine } from './fakeEngine';
import { WsClient } from './wsClient';

process.env.HEXSTEAD_QUIET = '1';

let server: RunningServer;
let base: string;
let staticDir: string;

beforeAll(async () => {
  staticDir = mkdtempSync(path.join(tmpdir(), 'hexstead-static-'));
  writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>Hexstead</title><link rel="canonical" href="__SITE_URL__/" /><meta property="og:image" content="__SITE_URL__/og-image.jpg" />');
  mkdirSync(path.join(staticDir, 'assets'));
  writeFileSync(path.join(staticDir, 'assets', 'app.js'), 'console.log(1)');
  server = createServer({ engine: makeFakeEngine(), staticDir, heartbeatMs: 200 });
  const port = await server.listen(0, '127.0.0.1');
  base = `127.0.0.1:${port}`;
});
afterAll(async () => {
  WsClient.disposeAll();
  await server.close();
});

describe('http', () => {
  it('GET /health', async () => {
    const r = await fetch(`http://${base}/health`);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
  });

  it('serves static files with SPA fallback and blocks traversal', async () => {
    const a = await fetch(`http://${base}/assets/app.js`);
    expect(a.status).toBe(200);
    expect(a.headers.get('content-type')).toMatch(/javascript/);
    expect(a.headers.get('cache-control')).toMatch(/immutable/);
    const spa = await fetch(`http://${base}/room/ABCDE`);
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain('Hexstead');
    expect((await fetch(`http://${base}/missing.png`)).status).toBe(404);
    expect((await fetch(`http://${base}/..%2f..%2fetc%2fpasswd`)).status).not.toBe(200);
  });
});

describe('websocket', () => {
  it('SEO: fills site URL from the request, serves robots.txt + sitemap, noindex on room links', async () => {
    const home = await (await fetch(`http://${base}/`, { headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'play.example.com' } })).text();
    expect(home).toContain('href="https://play.example.com/"');
    expect(home).toContain('content="https://play.example.com/og-image.jpg"');
    expect(home).not.toContain('__SITE_URL__');
    // a forged host can't inject markup
    const forged = await (await fetch(`http://${base}/`, { headers: { 'x-forwarded-host': '"><script>x</script>' } })).text();
    expect(forged).not.toContain('<script>x');
    const room = await fetch(`http://${base}/room/ABCDE`);
    expect(room.headers.get('x-robots-tag')).toBe('noindex');
    expect((await fetch(`http://${base}/`)).headers.get('x-robots-tag')).toBeNull();
    const robots = await (await fetch(`http://${base}/robots.txt`)).text();
    expect(robots).toMatch(/Disallow: \/room\//);
    expect(robots).toMatch(/Sitemap: http:\/\/127\.0\.0\.1:\d+\/sitemap\.xml/);
    const sitemap = await fetch(`http://${base}/sitemap.xml`);
    expect(sitemap.headers.get('content-type')).toContain('xml');
    expect(await sitemap.text()).toContain('<loc>http://127.0.0.1:');
  });

  it('hello → welcome, createRoom → room', async () => {
    const c = new WsClient(`ws://${base}/ws`);
    await c.open();
    const w = await c.hello(null, 'Ann');
    expect(w.token).toBeTruthy();
    const roomP = c.next('room');
    c.send({ t: 'createRoom', name: 'Ann' });
    const { room } = await roomP;
    expect(room.players[0].name).toBe('Ann');
    c.close();
  });

  it('rejects other upgrade paths', async () => {
    const ws = new WebSocket(`ws://${base}/nope`);
    await new Promise<void>((res) => {
      ws.on('error', () => res());
      ws.on('close', () => res());
    });
    expect(ws.readyState).not.toBe(WebSocket.OPEN);
  });

  it('closes sockets that send frames over 16 KB, server keeps running', async () => {
    const c = new WsClient(`ws://${base}/ws`);
    await c.open();
    await c.hello();
    c.ws.send('x'.repeat(17 * 1024));
    await new Promise((r) => c.ws.once('close', r));
    expect(c.closed?.code).toBe(1009);
    const d = new WsClient(`ws://${base}/ws`);
    await d.open();
    await d.hello();
    d.close();
  });

  it('garbage messages get errors, not crashes', async () => {
    const c = new WsClient(`ws://${base}/ws`);
    await c.open();
    await c.hello();
    const e = c.next('error');
    c.ws.send('{{{');
    expect((await e).message).toMatch(/JSON/);
    const e2 = c.next('error');
    c.ws.send(Buffer.from([1, 2, 3]), { binary: true });
    expect((await e2).message).toMatch(/Binary/);
    c.close();
  });

  it('reconnect over a new socket restores the seat', async () => {
    const a = new WsClient(`ws://${base}/ws`);
    await a.open();
    const { token } = await a.hello(null, 'A');
    const rp = a.next('room');
    a.send({ t: 'createRoom', name: 'A' });
    const code = (await rp).room.code;
    a.ws.terminate();
    const a2 = new WsClient(`ws://${base}/ws`);
    await a2.open();
    const roomP = a2.next('room');
    const histP = a2.next('chatHistory');
    await a2.hello(token);
    const r = await roomP;
    await histP;
    expect(r.room.code).toBe(code);
    expect(r.you).toBe('p0');
    a2.close();
  });

  it('heartbeat terminates sockets that stop answering pings', async () => {
    const c = new WsClient(`ws://${base}/ws`);
    await c.open();
    // ws auto-answers pings, so simulate a dead peer by pausing the underlying TCP socket.
    const sock = (c.ws as unknown as { _socket: { pause(): void; resume(): void } })._socket;
    sock.pause();
    await new Promise((r) => setTimeout(r, 700)); // > 2 heartbeat intervals
    const closed = new Promise((r) => c.ws.once('close', r));
    sock.resume();
    await closed;
    expect(c.closed?.code).toBe(1006); // terminated, no close frame
  });
});
