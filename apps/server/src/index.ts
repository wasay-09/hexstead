import { loadEngine } from './engine';
import { createServer } from './server';
import { log } from './util';

process.on('uncaughtException', (e) => log('error', 'uncaught exception', e));
process.on('unhandledRejection', (e) => log('error', 'unhandled rejection', e));

const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || undefined;

const engine = await loadEngine();
const server = createServer({ engine, staticDir: process.env.STATIC_DIR });
const actual = await server.listen(port, host);
log('info', `Hexstead server listening on :${actual} (ws path /ws)`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    log('info', `${sig} received, shutting down`);
    server.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
