// F10: reconnect after a page refresh mid-game (lobby, setup, turn, trade, discard, rush).
import { test, expect } from '@playwright/test';
import { act, botStep, closeAll, joinRoom, createRoom, leaks, newPlayer, runBots, seg, setupTable, shot, view, type P } from './helpers';

async function reload(p: P) {
  await p.page.reload();
  await expect(p.page.getByRole('toolbar', { name: 'Actions' })).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => (await view(p))?.me ?? null, { timeout: 10000 }).not.toBeNull();
}

test('F10: lobby refresh keeps the seat', async ({ browser }) => {
  const host = await newPlayer(browser, 'Ada');
  const guest = await newPlayer(browser, 'Bo', { mobile: true });
  const code = await createRoom(host);
  await joinRoom(guest, code);
  await guest.page.reload();
  await expect(guest.page.getByText('Table rules')).toBeVisible();
  await expect(guest.page.getByRole('listitem').filter({ hasText: 'Bo' }).getByText('you')).toBeVisible();
  await expect(host.page.getByText(/Players 2\/4/)).toBeVisible();
  for (const p of [host, guest]) expect.soft(p.errors).toEqual([]);
  await closeAll([host, guest]);
});

test('F10: classic refresh mid-setup, mid-turn, with an open offer, and while owing a discard', async ({ browser }) => {
  test.setTimeout(300_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo', 'Cy'], { mobile: [false, true, false], configure: async (h) => seg(h, 'Turn timer', 'Off') });

  // mid-setup: whoever must place reloads, then places
  const v0 = await view(all[0]);
  let who: P | null = null;
  for (const p of all) if ((await view(p)).me === v0.players[v0.currentPlayer].id) who = p;
  await reload(who!);
  await expect(who!.page.getByLabel(/^Build settlement/).first()).toBeVisible();
  await runBots(all, async () => (await view(all[0])).phase === 'preRoll', { timeout: 60000 });

  // a few turns
  for (let i = 0; i < 4; i++) {
    const before = (await view(all[0])).turn;
    await runBots(all, async () => (await view(all[0])).turn > before, { bot: () => ({ build: false, trade: false }) });
  }

  // mid-turn: current player rolls, reloads, still in main with the same hand, then ends turn
  await runBots(all, async () => {
    for (const p of all) {
      const v = await view(p);
      if (v.phase === 'main' && v.players[v.currentPlayer].id === v.me && !Object.keys(v.pendingDiscards).length) return true;
    }
    return false;
  }, { bot: () => ({ build: false, trade: false, noEnd: true }) });
  let cur: P = all[0];
  for (const p of all) {
    const v = await view(p);
    if (v.players[v.currentPlayer].id === v.me) cur = p;
  }
  const handBefore = (await view(cur)).hand;
  const others = all.filter((p) => p !== cur);
  // open an offer to everyone before reloading
  const give = (['brick', 'lumber', 'wool', 'grain', 'ore'] as const).find((r) => handBefore.resources[r] > 0);
  if (give) {
    const want = (['brick', 'lumber', 'wool', 'grain', 'ore'] as const).find((r) => r !== give)!;
    await act(cur, { type: 'offerTrade', give: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, [give]: 1 }, get: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, [want]: 1 } });
    await expect(others[0].page.getByRole('list', { name: 'Trade offers' }).getByRole('listitem')).toHaveCount(1);
  }
  await cur.page.reload();
  // others see the player go away (badge or dimmed) then come back
  await expect(cur.page.getByRole('toolbar', { name: 'Actions' })).toBeVisible({ timeout: 15000 });
  const after = await view(cur);
  expect(after.hand).toEqual(handBefore);
  expect(after.phase).toBe('main');
  if (give) {
    await expect(cur.page.getByRole('list', { name: 'Trade offers' }).getByText('Your offer')).toBeVisible();
    // guest reloads too and still sees the offer
    await reload(others[0]);
    await expect(others[0].page.getByRole('list', { name: 'Trade offers' }).getByRole('listitem')).toHaveCount(1);
    await shot(others[0], `reconnect-offer-${others[0].mobile ? '390' : '1440'}`);
  }
  await expect.poll(async () => (await view(others[1])).players.every((p: any) => p.connected)).toBe(true);
  await cur.page.getByRole('button', { name: 'End turn' }).click();
  await expect.poll(async () => (await view(others[1])).players[(await view(others[1])).currentPlayer].id).not.toBe(after.me);

  // while owing a discard: play until a seven makes someone discard, reload that player, the dialog is back
  let reloadedOwer = false;
  await runBots(all, async () => {
    for (const p of all) {
      const v = await view(p);
      if (v.me && v.pendingDiscards[v.me]) {
        await reload(p);
        await expect(p.page.getByRole('dialog', { name: /Discard \d+ card/ })).toBeVisible();
        await shot(p, `reconnect-discard-${p.mobile ? '390' : '1440'}`);
        reloadedOwer = true;
        return true;
      }
    }
    return false;
  }, { timeout: 200000, bot: (p) => ({ build: false, trade: false }) });
  expect(reloadedOwer).toBe(true);
  // game continues after
  await runBots(all, async () => !Object.keys((await view(all[0])).pendingDiscards).length, { timeout: 20000 });

  // a second tab with the same identity takes over (closing the first is fine)
  const ctx = all[1].page.context();
  const tab2 = await ctx.newPage();
  await tab2.goto(all[1].page.url());
  await expect(tab2.getByRole('toolbar', { name: 'Actions' })).toBeVisible({ timeout: 15000 });
  await tab2.screenshot({ path: 'replica/clone-screens/qa/reconnect-second-tab-390.png' });

  for (const p of all) {
    expect.soft(leaks(p), `${p.name} leaks`).toEqual([]);
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
  await closeAll(all);
});

test('F10: rush refresh keeps playing', async ({ browser }) => {
  test.setTimeout(200_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo'], { mode: 'rush', mobile: [true, false] });
  await runBots(all, async () => (await view(all[0])).phase === 'rush', { timeout: 60000 });
  const r0 = (await view(all[0])).rush.rolls;
  const hand = (await view(all[0])).hand;
  await reload(all[0]);
  const v = await view(all[0]);
  expect(v.phase).toBe('rush');
  if (v.rush.rolls === r0) expect(v.hand).toEqual(hand);
  await expect(all[0].page.getByRole('timer')).toBeVisible();
  await expect.poll(async () => (await view(all[0])).rush.rolls, { timeout: 20000 }).toBeGreaterThan(r0);
  await shot(all[0], 'reconnect-rush-390');
  for (const p of all) expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  await closeAll(all);
  void botStep;
});
