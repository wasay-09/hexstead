// §7 timers: a 15 s turn timer auto-places in setup and auto-rolls/ends idle turns.
import { test, expect } from '@playwright/test';
import { closeAll, runBots, seg, setupTable, shot, view } from './helpers';

test('turn timer 15 s: idle setup placement and idle turns are played by the server', async ({ browser }) => {
  test.setTimeout(240_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo'], { mobile: [false, true], configure: async (h) => seg(h, 'Turn timer', '15s') });
  const [host] = all;
  let v = await view(host);
  expect(v.settings.turnTimer).toBe(15);
  expect(v.deadline).toBeGreaterThan(Date.now() + 10000);
  // the ring around the active player's avatar
  await expect(host.page.locator('.timer-ring')).toHaveCount(1);
  await shot(all[1], 'timer-setup-390');

  // nobody touches anything: first placement is auto-played after ~15 s
  const placerId = v.players[v.currentPlayer].id;
  let placer = all[0];
  for (const p of all) if ((await view(p)).me === placerId) placer = p;
  const t0 = Date.now();
  await expect.poll(async () => Object.keys((await view(host)).buildings).length, { timeout: 25000, intervals: [500] }).toBe(1);
  const waited = (Date.now() - t0) / 1000;
  expect(waited).toBeGreaterThan(12);
  v = await view(host);
  expect(Object.keys(v.roads)).toHaveLength(1);
  const autos = host.msgs.filter((m) => m.t === 'events').flatMap((m) => m.events).filter((e: any) => e.type === 'autoAction');
  expect(autos.length).toBeGreaterThan(0);
  // the idle player is told the game moved for them
  await expect(placer.page.locator('.fx-banner:not([inert])').filter({ hasText: "Time's up" })).toBeVisible({ timeout: 3000 });
  await shot(placer, `timer-timesup-${placer.mobile ? '390' : '1440'}`);

  // finish setup quickly, then let a whole turn time out
  await runBots(all, async () => (await view(host)).phase === 'preRoll', { timeout: 60000 });
  v = await view(host);
  const turn = v.turn;
  const t1 = Date.now();
  await expect.poll(async () => (await view(host)).turn, { timeout: 40000, intervals: [500] }).toBeGreaterThan(turn);
  const turnWait = (Date.now() - t1) / 1000;
  expect(turnWait).toBeGreaterThan(12);
  expect(turnWait).toBeLessThan(35); // a seven adds a ≥15 s sub-timer for the bandit
  v = await view(host);
  expect(v.diceHistory.length).toBeGreaterThanOrEqual(1); // it rolled for the idle player
  await shot(host, 'timer-after-autoturn-1440');
  for (const p of all) expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  await closeAll(all);
});
