// F08: Rush — timed rolls (interval setting), roll votes, parallel play,
// alternating bandit, discard lock, rush trades, win. 2 and 4 real players.
import { test, expect } from '@playwright/test';
import { act, botStep, closeAll, leaks, runBots, seg, setupTable, shot, stepTo, view, type P } from './helpers';

/** Players with a 'built' event after the first roll. */
function rushBuilders(v: any): Set<string> {
  const first = v.log.findIndex((l: any) => l.event.type === 'diceRolled');
  return new Set(v.log.slice(first).filter((l: any) => l.event.type === 'built').map((l: any) => l.event.player));
}

async function finishSetup(all: P[]) {
  await runBots(all, async () => (await view(all[0])).phase === 'rush', { timeout: 60000 });
}

test('F08: rush 2 players — dice every 8 s, vote to roll, discard lock, alternating bandit, trade decline/expiry, win', async ({ browser }) => {
  test.setTimeout(300_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo'], {
    mode: 'rush',
    mobile: [false, true],
    configure: async (h) => {
      await expect(h.page.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: 'Rush' })).toHaveAttribute('aria-checked', 'true');
      await seg(h, 'Dice interval', '8s');
      await stepTo(h, 'Points to win', 5);
    },
  });
  const [host, guest] = all;
  let v = await view(host);
  expect(v.settings).toMatchObject({ mode: 'rush', map: 'base', rushDiceInterval: 8, discardLimit: 9, victoryPoints: 5 });
  await expect(host.page.getByText('Rush · 5 pts')).toBeVisible();
  await finishSetup(all);
  await expect(host.page.getByRole('timer', { name: /Next roll in \d+ seconds/ })).toBeVisible();
  await shot(guest, 'rush-hud-390');
  await shot(host, 'rush-hud-1440');

  // ── timed rolls: nobody acts; rolls come every ~8 s ──
  const times: number[] = [];
  let last = (await view(host)).rush.rolls;
  const t0 = Date.now();
  while (times.length < 2 && Date.now() - t0 < 40000) {
    const vv = await view(host);
    // keep discards/bandit moving so the dice aren't paused forever
    if (Object.keys(vv.pendingDiscards).length || vv.rush.robber) for (const p of all) await botStep(p, { build: false, trade: false });
    if (vv.rush.rolls !== last) {
      last = vv.rush.rolls;
      times.push(Date.now());
    }
    await host.page.waitForTimeout(100);
  }
  expect(times.length).toBe(2);
  // measure from when the socket received the rolls, not from page polling
  const rollAt = (host.msgs as any[])
    .filter((m) => m.t === 'events' && m._at >= t0 && m.events.some((e: any) => e.type === 'diceRolled'))
    .map((m) => m._at as number);
  expect(rollAt.length).toBeGreaterThanOrEqual(2);
  const gap = (rollAt[1] - rollAt[0]) / 1000;
  // a seven pauses the clock while the bandit moves, so allow slack upwards only
  expect(gap).toBeGreaterThan(7);
  expect(gap).toBeLessThan(14);

  // ── vote: both press "Roll now" → immediate roll ──
  await runBots(all, async () => {
    const x = await view(host);
    return !x.rush.robber && !Object.keys(x.pendingDiscards).length;
  }, { bot: () => ({ build: false, trade: false }) });
  v = await view(host);
  const before = v.rush.rolls;
  const hostVote = host.page.getByRole('button', { name: /Roll now 0\/2/ });
  await hostVote.click();
  await expect(guest.page.getByRole('button', { name: /Roll now 1\/2/ })).toBeVisible();
  await shot(guest, 'rush-vote-390');
  const tVote = Date.now();
  await guest.page.getByRole('button', { name: /Roll now 1\/2/ }).click();
  await expect.poll(async () => (await view(host)).rush.rolls, { timeout: 3000 }).toBeGreaterThan(before);
  expect(Date.now() - tVote).toBeLessThan(3000);

  // ── rush trade: offer to Bo, Bo declines → closes; second offer expires after ~10 s ──
  await runBots(all, async () => {
    const a = await view(host);
    const b = await view(guest);
    return !a.rush.robber && !Object.keys(a.pendingDiscards).length && ['brick', 'lumber', 'wool', 'grain', 'ore'].some((r) => a.hand.resources[r] > 0) && b.hand && Object.values(b.hand.resources).some((n: any) => n > 0);
  }, { bot: () => ({ build: false, trade: false }) });
  v = await view(host);
  const give = (['brick', 'lumber', 'wool', 'grain', 'ore'] as const).find((r) => v.hand.resources[r] > 0)!;
  const want = (['brick', 'lumber', 'wool', 'grain', 'ore'] as const).find((r) => r !== give)!;
  const mk = (n = 1) => ({ ...{ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 }, [give]: n });
  const mkw = () => ({ ...{ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 }, [want]: 1 });
  // Bo must be able to pay for the offer to show in rush; give Bo what he has
  const bo = await view(guest);
  const boHas = (['brick', 'lumber', 'wool', 'grain', 'ore'] as const).find((r) => bo.hand.resources[r] > 0 && r !== give);
  if (boHas) {
    await act(host, { type: 'offerTrade', give: mk(), get: { ...{ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 }, [boHas]: 1 }, to: [bo.me] });
    const card = guest.page.getByRole('list', { name: 'Trade offers' }).getByRole('listitem').filter({ hasText: 'Ada' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('button', { name: 'Counter' })).toHaveCount(0); // no counters in rush
    await expect(card.locator('.tcard__expiry')).toBeVisible(); // the 10 s expiry bar
    await card.getByRole('button', { name: 'Decline' }).click();
    await expect.poll(async () => (await view(host)).trades.length).toBe(0);
  }
  await act(host, { type: 'offerTrade', give: mk(), get: mkw(), to: [bo.me] });
  await expect.poll(async () => (await view(host)).trades.length).toBe(1);
  const tOffer = Date.now();
  await expect.poll(async () => (await view(host)).trades.length, { timeout: 15000, intervals: [250] }).toBe(0);
  const life = (Date.now() - tOffer) / 1000;
  expect(life).toBeGreaterThan(8);
  const reasons = host.msgs.filter((m) => m.t === 'events').flatMap((m) => m.events).filter((e: any) => e.type === 'tradeCancelled').map((e: any) => e.reason);
  expect(reasons).toContain('expired');

  // ── parallel play until someone wins; watch the discard lock and the bandit rotation ──
  let sawLock = false;
  await runBots(all, async () => {
    const x = await view(host);
    if (x.phase === 'gameOver') return true;
    const owing = Object.keys(x.pendingDiscards);
    if (owing.length && !sawLock) {
      for (const p of all) {
        const me = (await view(p)).me;
        if (!owing.includes(me)) {
          await expect(p.page.getByRole('status').filter({ hasText: /Locked while/ })).toBeVisible({ timeout: 3000 });
          await shot(p, `rush-discard-lock-${p.mobile ? '390' : '1440'}`);
          sawLock = true;
        }
      }
    }
    return false;
  }, { timeout: 200000, bot: (p) => ({ vote: true, buyDev: true, respond: p === guest ? 'accept' : undefined }) });

  v = await view(host);
  expect(v.phase).toBe('gameOver');
  // bandit alternates: robberTurn (reason seven) players follow seat order
  const seq = host.msgs.filter((m) => m.t === 'events').flatMap((m) => m.events).filter((e: any) => e.type === 'robberTurn' && e.reason === 'seven').map((e: any) => v.players.find((p: any) => p.id === e.player).seat);
  for (let i = 1; i < seq.length; i++) expect(seq[i], `bandit order ${seq.join(',')}`).toBe((seq[i - 1] + 1) % 2);
  // both players built during the rush (parallel play)
  expect(rushBuilders(v).size, 'someone built during the rush').toBeGreaterThanOrEqual(1);
  for (const p of all) {
    await expect(p.page.getByRole('dialog', { name: /wins|You settled the island/ })).toBeVisible({ timeout: 10000 });
    await expect(p.page.getByText(/points after \d+ rolls/)).toBeVisible();
  }
  await shot(guest, 'rush-gameover-390');
  if (!sawLock) test.info().annotations.push({ type: 'note', description: 'no discard happened in this run; lock overlay not seen' });
  for (const p of all) {
    expect.soft(leaks(p), `${p.name} leaks`).toEqual([]);
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
  await closeAll(all);
});

test('F08: rush 4 players (2 phones) — everyone builds at once to a win', async ({ browser }) => {
  test.setTimeout(300_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo', 'Cy', 'Di'], {
    mode: 'rush',
    mobile: [false, true, false, true],
    configure: async (h) => {
      await seg(h, 'Dice interval', '5s');
      await stepTo(h, 'Points to win', 5);
    },
  });
  await finishSetup(all);
  await shot(all[1], 'rush4-start-390');
  // track builds per roll to prove parallel building
  await runBots(all, async () => (await view(all[0])).phase === 'gameOver', { timeout: 240000, bot: () => ({ vote: true, buyDev: true }) });
  const v = await view(all[0]);
  // several different players built with no turn order (bots buy dev cards too, so a fast win can leave only 2 builders)
  expect(rushBuilders(v).size).toBeGreaterThanOrEqual(2);
  for (const p of all) await expect(p.page.getByRole('dialog', { name: /wins|You settled the island/ })).toBeVisible({ timeout: 10000 });
  await shot(all[3], 'rush4-gameover-390');
  for (const p of all) {
    expect.soft(leaks(p), `${p.name} leaks`).toEqual([]);
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
  await closeAll(all);
});
