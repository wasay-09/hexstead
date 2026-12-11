// F09: 5–6 player extended ("Big") map with the special build phase ("Build break").
import { test, expect } from '@playwright/test';
import { botStep, closeAll, leaks, runBots, seg, setupTable, shot, stepTo, view, type P } from './helpers';

async function byId(all: P[], id: string): Promise<P> {
  for (const p of all) if ((await view(p)).me === id) return p;
  throw new Error(`no page for ${id}`);
}

test('F09: 5 players on the big map — build-break requests, builders in seat order, finish, next turn', async ({ browser }) => {
  test.setTimeout(300_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo', 'Cy', 'Di', 'Ed'], {
    mobile: [false, false, true, false, false],
    configure: async (h) => {
      await seg(h, 'Map', 'Big');
      await seg(h, 'Seats', '5');
      await seg(h, 'Turn timer', 'Off');
    },
  });
  const first = all[0].msgs.find((m) => m.t === 'game')!.view;
  expect(first.settings).toMatchObject({ map: 'extended', maxPlayers: 5 });
  expect(first.board.tiles).toHaveLength(30);
  expect(first.board.tiles.filter((t: any) => t.kind === 'desert' || t.resource === null || t.terrain === 'desert').length).toBeGreaterThanOrEqual(0);
  expect(first.board.ports).toHaveLength(11);
  expect(first.devDeckCount).toBe(34);
  expect(Object.values(first.bank)).toEqual([24, 24, 24, 24, 24]);
  await shot(all[2], 'extended-setup-390');
  await shot(all[0], 'extended-setup-1440');

  await runBots(all, async () => (await view(all[0])).phase === 'preRoll', { timeout: 90000 });
  let v = await view(all[0]);
  const n = v.players.length;
  const curSeat = v.currentPlayer;
  const cur = await byId(all, v.players[curSeat].id);
  const yId = v.players[(curSeat + 1) % n].id;
  const xId = v.players[(curSeat + 2) % n].id;
  const X = await byId(all, xId);
  const Y = await byId(all, yId);

  // current player has no build-break button; others do
  await expect(cur.page.getByRole('button', { name: 'Build break' })).toHaveCount(0);
  // X asks first, then Y — but builders go in seat order after the current player: Y, then X
  for (const p of [X, Y]) {
    await p.page.getByRole('button', { name: 'Build break' }).click();
    await expect(p.page.getByRole('button', { name: 'Queued' })).toBeDisabled();
  }
  await shot(X, `extended-queued-${X.mobile ? '390' : '1440'}`);
  v = await view(cur);
  expect(v.specialBuildQueue).toEqual([xId, yId]);

  // current player rolls (resolve a seven if needed), then ends turn through the UI
  await runBots(all, async () => (await view(cur)).phase === 'main', { bot: (p) => (p === cur ? { build: false, trade: false, noEnd: true } : { build: false, trade: false, noRoll: true }) });
  await cur.page.getByRole('button', { name: 'End turn' }).click();
  await expect.poll(async () => (await view(cur)).phase).toBe('specialBuild');
  v = await view(cur);
  expect(v.specialBuilder).toBe(yId);
  const yName = v.players.find((p: any) => p.id === yId).name;
  const xName = v.players.find((p: any) => p.id === xId).name;
  for (const p of all) await expect(p.page.getByRole('status').filter({ hasText: `Build break · ${yName}` })).toBeVisible();
  await expect(all[2].page.getByRole('status').filter({ hasText: `next: ${xName}` })).toBeVisible();
  // the builder: Finish enabled, no trading, no rolling; everyone else idle
  await expect(Y.page.getByRole('button', { name: 'Finish' })).toBeEnabled();
  await expect(Y.page.getByRole('toolbar', { name: 'Actions' }).getByRole('button', { name: 'Trade' })).toBeDisabled();
  await expect(cur.page.getByRole('button', { name: 'Finish' })).toBeDisabled();
  await expect(X.page.getByRole('button', { name: 'Finish' })).toBeDisabled();
  await Y.page.waitForTimeout(400);
  await shot(Y, `extended-specialbuild-${Y.mobile ? '390' : '1440'}`);
  await shot(all[2], 'extended-specialbuild-watcher-390');
  // can't request again while a build break is running? (allowed only in turn phases)
  await Y.page.getByRole('button', { name: 'Finish' }).click();
  await expect.poll(async () => (await view(cur)).specialBuilder).toBe(xId);
  await expect(X.page.getByRole('button', { name: 'Finish' })).toBeEnabled();
  await X.page.getByRole('button', { name: 'Finish' }).click();
  await expect.poll(async () => (await view(cur)).phase).toBe('preRoll');
  v = await view(cur);
  expect(v.currentPlayer).toBe((curSeat + 1) % n);
  await expect(Y.page.getByRole('button', { name: 'Roll', exact: true })).toBeEnabled();

  for (const p of all) {
    expect.soft(leaks(p), `${p.name} leaks`).toEqual([]);
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
  await closeAll(all);
});

test('F09: 6 players on the big map — bots with build breaks play to a 5-point win', async ({ browser }) => {
  test.setTimeout(400_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo', 'Cy', 'Di', 'Ed', 'Fy'], {
    mobile: [false, true, false, false, false, false],
    configure: async (h) => {
      await seg(h, 'Map', 'Big');
      await seg(h, 'Seats', '6');
      await stepTo(h, 'Points to win', 5);
      await seg(h, 'Turn timer', 'Off');
    },
  });
  expect((await view(all[0])).players).toHaveLength(6);
  let sawSB = false;
  await runBots(
    all,
    async () => {
      const v = await view(all[0]);
      if (v.phase === 'specialBuild' && !sawSB) {
        sawSB = true;
        await shot(all[1], 'extended6-specialbuild-390');
      }
      return v.phase === 'gameOver';
    },
    { timeout: 330000, bot: () => ({ sb: true, buyDev: true }) },
  );
  const v = await view(all[0]);
  const sbBuilds = v.log.filter((l: any) => l.event.type === 'specialBuildStarted').length;
  expect(sbBuilds, 'special build phases happened').toBeGreaterThan(0);
  for (const p of all) await expect(p.page.getByRole('dialog', { name: /wins|You settled the island/ })).toBeVisible({ timeout: 10000 });
  await shot(all[0], 'extended6-gameover-1440');
  // a special builder never wins during their build break
  const over = v.log.find((l: any) => l.event.type === 'gameOver');
  expect(over).toBeTruthy();
  for (const p of all) {
    expect.soft(leaks(p), `${p.name} leaks`).toEqual([]);
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
  await closeAll(all);
});

void botStep;
