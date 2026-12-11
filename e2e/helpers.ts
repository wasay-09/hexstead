// Shared helpers for the QA specs. Real server + Vite dev app.
//
// Test hooks: the app is served by Vite in dev, so a page can import its own
// modules by URL. `window.__hx()` returns the live `net` client (the very same
// module instance the app uses) and the engine helpers. Bots use it to read
// the player's view and send actions over the player's own WebSocket — the
// server sees exactly what a click would send. UI-under-test is still driven
// through the UI; bots only fast-forward the boring parts.
import { expect, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';

export const SHOTS = 'replica/clone-screens/qa';
fs.mkdirSync(SHOTS, { recursive: true });

export const DESKTOP = { viewport: { width: 1440, height: 900 } };
export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

const INIT = `
window.__imp = (u) => import(u);
window.__hx = async () => {
  const [c, E] = await Promise.all([import('/src/net/client.ts'), import('/src/game/engine.ts')]);
  return { net: c.net, E };
};
window.__botStep = async (opts) => {
  opts = opts || {};
  const { net, E } = await window.__hx();
  const v = net.state.view;
  if (!v || !v.me || !v.hand) return 'noview';
  if (Object.keys(net.state.pending).length) return 'busy';
  const me = v.me;
  const RES = ['brick', 'lumber', 'wool', 'grain', 'ore'];
  const rush = v.settings.mode === 'rush';
  const cur = v.players[v.currentPlayer] && v.players[v.currentPlayer].id;
  const hand = v.hand.resources;
  const act = (a) => { net.act(a); return a.type; };
  const pips = (n) => (n ? 6 - Math.abs(7 - n) : 0);
  const vScore = (vid) => { let s = 0; for (const t of v.board.tiles) if (t.vertices.includes(vid)) s += pips(t.number); return s; };
  const best = (ids, score) => ids.slice().sort((a, b) => score(b) - score(a))[0];
  if (v.phase === 'gameOver') return 'over';
  const owed = v.pendingDiscards[me];
  if (owed) {
    const pick = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
    const h = { ...hand };
    for (let i = 0; i < owed; i++) { const r = RES.slice().sort((a, b) => h[b] - h[a])[0]; pick[r]++; h[r]--; }
    return act({ type: 'discard', resources: pick });
  }
  if (Object.keys(v.pendingDiscards).length) return 'wait';
  if (v.phase === 'setup') {
    if (cur !== me) return 'wait';
    if (v.setup.step === 'settlement') return act({ type: 'placeSettlement', vertex: best(E.legalSettlementVertices(v, me), vScore) });
    return act({ type: 'placeRoad', edge: E.legalRoadEdges(v, me)[0] });
  }
  const robberMove = (!rush && v.phase === 'moveRobber' && cur === me) || (rush && v.rush && v.rush.robber && v.rush.robber.player === me && v.rush.robber.step === 'move');
  if (robberMove) {
    const tiles = E.legalRobberTiles(v, me);
    const t = tiles.find((t) => E.robberCandidates(v, me, t).length) ?? tiles[0];
    return act({ type: 'moveRobber', tile: t });
  }
  if (!rush && v.phase === 'steal' && cur === me) return act({ type: 'steal', victim: E.robberCandidates(v, me, v.robber)[0] });
  if (rush && v.rush && v.rush.robber && v.rush.robber.player === me && v.rush.robber.step === 'steal') return act({ type: 'steal', victim: v.rush.robber.candidates[0] });
  if ((!rush && v.phase === 'roadBuilding' && cur === me) || (rush && (v.freeRoads[me] || 0) > 0)) return act({ type: 'placeRoad', edge: E.legalRoadEdges(v, me)[0] });
  if (rush && v.rush && v.rush.robber && v.rush.robber.player === me) return 'wait';
  const can = E.whatCanIDo(v, me);
  if (opts.sb && can.canRequestSpecialBuild) {
    const C = E.COSTS;
    const aff = (c) => RES.every((r) => hand[r] >= c[r]);
    if (aff(C.road) || aff(C.settlement) || aff(C.city) || aff(C.devCard)) return act({ type: 'requestSpecialBuild' });
  }
  if (opts.noRoll && can.canRoll) return 'wait-roll';
  if (can.canRoll) return act({ type: 'rollDice' });
  if (opts.respond) {
    for (const o of v.trades) {
      if (o.from !== me && o.to.includes(me) && (o.responses[me] || 'pending') === 'pending') {
        const ok = RES.every((r) => hand[r] >= o.get[r]);
        return act({ type: 'respondTrade', offerId: o.id, response: ok && opts.respond === 'accept' ? 'accept' : 'decline' });
      }
    }
  }
  if (opts.build !== false) {
    const cities = can.canBuildCity ? E.legalCityVertices(v, me) : [];
    if (cities.length) return act({ type: 'placeCity', vertex: best(cities, vScore) });
    const setts = can.canBuildSettlement ? E.legalSettlementVertices(v, me) : [];
    if (setts.length) return act({ type: 'placeSettlement', vertex: best(setts, vScore) });
    if (can.canBuildRoad && !setts.length && (opts.roads !== false)) {
      const es = E.legalRoadEdges(v, me);
      if (es.length && (v.players.find((p) => p.id === me).roadsLeft > 2)) return act({ type: 'placeRoad', edge: es[Math.floor(Math.random() * es.length)] });
    }
    if (opts.buyDev && can.canBuyDevCard) return act({ type: 'buyDevCard' });
    if (can.canBankTrade && opts.trade !== false) {
      const C = E.COSTS;
      const mySetts = Object.entries(v.buildings).filter(([, b]) => b.owner === me && b.kind === 'settlement').length;
      const goal = mySetts > 0 && v.players.find((p) => p.id === me).citiesLeft > 0 ? C.city : C.settlement;
      const ratios = E.tradeRatios(v, me);
      const need = RES.filter((r) => hand[r] < goal[r]);
      const give = RES.filter((r) => hand[r] - goal[r] >= ratios[r]).sort((a, b) => hand[b] - goal[b] - (hand[a] - goal[a]))[0];
      const getR = need.find((r) => !v.bank || v.bank[r] > 0);
      if (give && getR && give !== getR) {
        const g = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 }; g[give] = ratios[give];
        const t = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 }; t[getR] = 1;
        return act({ type: 'bankTrade', give: g, get: t });
      }
    }
  }
  if (rush) {
    if (opts.vote && can.canVoteRoll && !(v.rush && v.rush.votes.includes(me))) return act({ type: 'voteRoll' });
    return 'idle';
  }
  if (opts.noEnd) return 'wait-end';
  if (can.canEndTurn) return act({ type: 'endTurn' });
  return 'idle';
};
`;

export interface P {
  page: Page;
  name: string;
  errors: string[];
  /** Parsed server messages received on this page's socket. */
  msgs: any[];
  mobile: boolean;
}

/** Console noise that is not an app bug (socket closing on reload etc.). */
const BENIGN = [/WebSocket is closed before the connection/i, /ERR_CONNECTION_REFUSED/, /\[vite\]/i, /Failed to load resource.*favicon/i];

export async function newPlayer(browser: Browser, name: string, opts: { mobile?: boolean; goto?: string } = {}): Promise<P> {
  const ctx = await browser.newContext(opts.mobile ? PHONE : DESKTOP);
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  const p: P = { page, name, errors: [], msgs: [], mobile: !!opts.mobile };
  page.on('console', (m) => {
    if (m.type() === 'error' && !BENIGN.some((b) => b.test(m.text()))) p.errors.push(m.text());
  });
  page.on('pageerror', (e) => p.errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 500) p.errors.push(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on('websocket', (ws) => {
    if (!ws.url().endsWith('/ws')) return;
    ws.on('framereceived', (f) => {
      try {
        const m = JSON.parse(typeof f.payload === 'string' ? f.payload : f.payload.toString());
        if (m.t === 'game' || m.t === 'events' || m.t === 'room') p.msgs.push(Object.assign(m, { _at: Date.now() }));
        if (p.msgs.length > 4000) p.msgs.splice(0, 1000);
      } catch {
        /* ignore */
      }
    });
  });
  await page.goto(opts.goto ?? '/');
  if (!opts.goto) await page.getByPlaceholder('e.g. Juniper').fill(name);
  return p;
}

export async function createRoom(host: P, mode: 'classic' | 'rush' = 'classic'): Promise<string> {
  await host.page.locator(`.modecard--${mode}`).click();
  await host.page.waitForURL(/\/room\/[A-Z0-9]{5}/);
  await expect(host.page.getByText('Table rules')).toBeVisible();
  return host.page.url().split('/room/')[1].slice(0, 5);
}

export async function joinRoom(p: P, code: string, ready = true) {
  await p.page.getByLabel('Room code').fill(code);
  await p.page.getByLabel('Room code').press('Enter');
  await p.page.waitForURL(/\/room\//);
  await expect(p.page.getByText('Table rules')).toBeVisible();
  if (ready) await readyUp(p);
}

export async function readyUp(p: P) {
  const btn = p.page.getByRole('button', { name: /I'm ready|Ready!/ });
  await expect(btn).toBeVisible();
  if ((await btn.getAttribute('aria-pressed')) !== 'true') await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
}

/** Pick a radio in a labelled Segmented control. */
export async function seg(p: P, group: string, option: string) {
  await p.page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name: option, exact: true }).click();
  await expect(p.page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name: option, exact: true })).toHaveAttribute('aria-checked', 'true');
}

export async function stepTo(p: P, label: string, target: number) {
  const g = p.page.getByRole('group', { name: label, exact: true });
  for (let i = 0; i < 30; i++) {
    const cur = Number(await g.locator('output').textContent());
    if (cur === target) return;
    await g.getByRole('button', { name: cur < target ? `More: ${label}` : `Fewer: ${label}` }).click();
    await expect(g.locator('output')).not.toHaveText(String(cur));
  }
  throw new Error(`could not set ${label} to ${target}`);
}

export async function toggle(p: P, label: string, on: boolean) {
  const t = p.page.getByRole('switch', { name: label });
  if ((await t.getAttribute('aria-checked')) !== String(on)) await t.click();
  await expect(t).toHaveAttribute('aria-checked', String(on));
}

export async function startGame(host: P, all: P[]) {
  const start = host.page.getByRole('button', { name: /Start game/ });
  await expect(start).toBeEnabled({ timeout: 15000 });
  await start.click();
  for (const p of all) await expect(p.page.getByRole('toolbar', { name: 'Actions' })).toBeVisible({ timeout: 20000 });
}

/** Lobby: create, configure, join, start. Returns players with host first. */
export async function setupTable(
  browser: Browser,
  names: string[],
  opts: { mode?: 'classic' | 'rush'; mobile?: boolean[]; configure?: (host: P) => Promise<void> } = {},
): Promise<{ all: P[]; code: string }> {
  const all: P[] = [];
  for (let i = 0; i < names.length; i++) all.push(await newPlayer(browser, names[i], { mobile: opts.mobile?.[i] }));
  const code = await createRoom(all[0], opts.mode ?? 'classic');
  if (opts.configure) await opts.configure(all[0]);
  for (const g of all.slice(1)) await joinRoom(g, code);
  await startGame(all[0], all);
  return { all, code };
}

export async function view(p: P): Promise<any> {
  return p.page.evaluate(async () => (await (window as any).__hx()).net.state.view);
}

export async function act(p: P, action: any) {
  await p.page.evaluate(async (a) => (await (window as any).__hx()).net.act(a), action);
}

export interface BotOpts {
  build?: boolean;
  buyDev?: boolean;
  trade?: boolean;
  roads?: boolean;
  vote?: boolean;
  noRoll?: boolean;
  noEnd?: boolean;
  respond?: 'accept' | 'decline';
  /** extended map: ask for a build break when holding something to build */
  sb?: boolean;
}

export async function botStep(p: P, opts: BotOpts = {}): Promise<string> {
  return p.page.evaluate(async (o) => (window as any).__botStep(o), opts);
}

/** Step every bot until `until()` is true. Bots per player may differ. */
export async function runBots(players: P[], until: () => Promise<boolean>, opts: { timeout?: number; bot?: (p: P) => BotOpts | null; tick?: number } = {}) {
  const end = Date.now() + (opts.timeout ?? 120000);
  while (Date.now() < end) {
    if (await until()) return;
    for (const p of players) {
      const o = opts.bot ? opts.bot(p) : {};
      if (o === null) continue;
      await botStep(p, o).catch(() => 'err');
    }
    await players[0].page.waitForTimeout(opts.tick ?? 120);
  }
  throw new Error('runBots timed out');
}

/** Hidden-information audit over every game message a player received. */
export function leaks(p: P): string[] {
  const out: string[] = [];
  let me: string | null = null;
  for (const m of p.msgs) {
    if (m.t === 'room') {
      me = m.you;
      continue;
    }
    if (m.t === 'game') {
      const v = m.view;
      me = v.me;
      const over = v.phase === 'gameOver';
      for (const pl of v.players) {
        if (pl.id === v.me || over) continue;
        if ('resources' in pl || 'devCards' in pl || pl.revealedResources || pl.revealedDevCards) out.push(`view: player ${pl.id} private fields visible to ${v.me}`);
      }
      if (v.hand && v.me === null) out.push('spectator has a hand');
      if ('devDeck' in v) out.push('devDeck order in view');
      if ('rng' in v || 'diceState' in v) out.push('rng/diceState in view');
      if (v.rush?.boughtSinceRoll) for (const k of Object.keys(v.rush.boughtSinceRoll)) if (k !== v.me && v.rush.boughtSinceRoll[k]?.length) out.push(`rush.boughtSinceRoll[${k}] visible to ${v.me}`);
      if (!over) for (const l of v.log ?? []) out.push(...eventLeak(l.event, v.me).map((s) => `log: ${s}`));
    }
    if (m.t === 'events') for (const e of m.events) out.push(...eventLeak(e, me).map((s) => `event: ${s}`));
  }
  return [...new Set(out)];
}

function eventLeak(e: any, me: string | null): string[] {
  const out: string[] = [];
  if (e.type === 'stolen' && e.resource && me !== e.thief && me !== e.victim) out.push(`stolen resource ${e.resource} visible to ${me}`);
  if (e.type === 'devCardBought' && e.card && e.player !== me) out.push(`bought card ${e.card} of ${e.player} visible to ${me}`);
  // discards are public (engine change): `discarded.resources` is visible to everyone
  return out;
}

export async function shot(p: P, name: string) {
  await p.page.screenshot({ path: `${SHOTS}/${name}.png` });
}

export async function closeAll(all: P[]) {
  for (const p of all) await p.page.context().close().catch(() => {});
}
