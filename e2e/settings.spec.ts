// F01/F02/F11: host settings in the lobby, and each one taking effect in the game.
import { test, expect } from '@playwright/test';
import { act, botStep, closeAll, createRoom, joinRoom, leaks, newPlayer, readyUp, runBots, seg, setupTable, shot, startGame, stepTo, toggle, view, type P } from './helpers';


test('F01: host settings propagate to guests, guests are read-only, changes un-ready, private room hidden', async ({ browser }) => {
  const hostName = `Ada${Math.floor(Math.random() * 9000 + 1000)}`;
  const host = await newPlayer(browser, hostName);
  const guest = await newPlayer(browser, 'Bo', { mobile: true });
  const lurker = await newPlayer(browser, 'Cy');
  const code = await createRoom(host);
  await joinRoom(guest, code);

  // private by default → not listed
  await lurker.page.getByRole('button', { name: 'Refresh room list' }).click();
  await lurker.page.waitForTimeout(500);
  await expect(lurker.page.getByText(`${hostName}'s table`)).toHaveCount(0);

  await seg(host, 'Mode', 'Rush');
  await expect(guest.page.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: 'Rush' })).toHaveAttribute('aria-checked', 'true');
  await expect(guest.page.getByRole('radiogroup', { name: 'Dice interval' })).toBeVisible();
  await expect(host.page.getByRole('radiogroup', { name: 'Map' }).getByRole('radio', { name: 'Big' })).toBeDisabled();
  await seg(host, 'Dice interval', '8s');
  await seg(host, 'Mode', 'Classic');
  await seg(host, 'Map', 'Big');
  await expect(host.page.getByRole('radiogroup', { name: 'Seats' }).getByRole('radio')).toHaveText(['5', '6']);
  await seg(host, 'Map', 'Base');
  await seg(host, 'Seats', '3');
  await stepTo(host, 'Points to win', 12);
  await stepTo(host, 'Hand limit', 9);
  await seg(host, 'Dice', 'Random');
  await toggle(host, 'Friendly bandit', false);
  await seg(host, 'Turn timer', '30s');
  await toggle(host, 'Hide bank cards', true);
  await toggle(host, 'Private room', false);

  // guest sees every value, cannot change any
  const g = guest.page;
  await expect(g.getByText('host decides')).toBeVisible();
  await expect(g.getByRole('radiogroup', { name: 'Seats' }).getByRole('radio', { name: '3' })).toHaveAttribute('aria-checked', 'true');
  await expect(g.getByRole('group', { name: 'Points to win' }).locator('output')).toHaveText('12');
  await expect(g.getByRole('group', { name: 'Hand limit' }).locator('output')).toHaveText('9');
  await expect(g.getByRole('radiogroup', { name: 'Dice' }).getByRole('radio', { name: 'Random' })).toHaveAttribute('aria-checked', 'true');
  await expect(g.getByRole('switch', { name: 'Friendly bandit' })).toHaveAttribute('aria-checked', 'false');
  await expect(g.getByRole('radiogroup', { name: 'Turn timer' }).getByRole('radio', { name: '30s' })).toHaveAttribute('aria-checked', 'true');
  await expect(g.getByRole('switch', { name: 'Hide bank cards' })).toHaveAttribute('aria-checked', 'true');
  await expect(g.getByRole('switch', { name: 'Private room' })).toHaveAttribute('aria-checked', 'false');
  await expect(g.getByRole('switch', { name: 'Hide bank cards' })).toBeDisabled();
  await expect(g.getByRole('group', { name: 'Points to win' }).getByRole('button', { name: 'More: Points to win' })).toBeDisabled();
  await expect(g.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: 'Rush' })).toBeDisabled();
  await expect(g.getByText('Open seat')).toHaveCount(1); // 3 seats, 2 taken
  await shot(guest, 'lobby-guest-settings-390');
  await shot(host, 'lobby-host-settings-1440');

  // settings change un-readied the guest
  await expect(g.getByRole('button', { name: /I'm ready/ })).toHaveAttribute('aria-pressed', 'false');
  await expect(host.page.getByRole('button', { name: /Start game/ })).toBeDisabled();
  await expect(host.page.getByText(/Waiting for Bo/)).toBeVisible();

  // public now → listed
  await lurker.page.getByRole('button', { name: 'Refresh room list' }).click();
  const row = lurker.page.getByRole('listitem').filter({ hasText: `${hostName}'s table` });
  await expect(row).toBeVisible({ timeout: 5000 });
  await expect(row).toContainText('Classic · base map · 12 pts · random dice');
  await expect(row).toContainText('2/3');
  await shot(lurker, 'home-public-rooms-1440');

  // seats cannot drop below the players present
  await expect(host.page.getByRole('radiogroup', { name: 'Seats' }).getByRole('radio', { name: '2' })).toBeEnabled();
  await readyUp(guest);
  await startGame(host, [host, guest]);
  const v = await view(host);
  expect(v.settings).toMatchObject({ mode: 'classic', map: 'base', maxPlayers: 3, victoryPoints: 12, discardLimit: 9, dice: 'random', friendlyRobber: false, turnTimer: 30, hideBankCards: true, privateRoom: false });
  await expect(host.page.getByText('Classic · 12 pts')).toBeVisible();
  for (const p of [host, guest, lurker]) expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  await closeAll([host, guest, lurker]);
});

test('F11: points-to-win 3, hidden bank, random dice → quick win, game-over screen with stats + dice histogram, rematch', async ({ browser }) => {
  const { all } = await setupTable(browser, ['Ada', 'Bo'], {
    mobile: [false, true],
    configure: async (h) => {
      await stepTo(h, 'Points to win', 3);
      await seg(h, 'Dice', 'Random');
      await toggle(h, 'Hide bank cards', true);
      await seg(h, 'Turn timer', 'Off');
    },
  });
  const [host, guest] = all;
  await expect(host.page.getByText('Classic · 3 pts')).toBeVisible();
  // hidden bank: no counts in the UI, null in the data
  await expect(host.page.getByLabel('Bank').getByTitle('Bank counts are hidden in this room')).toBeVisible();
  await expect(guest.page.getByLabel('Bank').getByTitle('Bank counts are hidden in this room')).toBeVisible();
  for (const p of all) expect((await view(p)).bank).toBeNull();
  expect(host.msgs.filter((m) => m.t === 'game').every((m) => m.view.bank === null)).toBe(true);
  await shot(guest, 'hidden-bank-390');

  await runBots(all, async () => (await view(host)).phase === 'gameOver', { timeout: 120000 });
  const v = await view(host);
  expect(v.settings.dice).toBe('random');
  const winner = v.players.find((p: any) => p.id === v.winner);
  expect(winner).toBeTruthy();
  for (const p of all) {
    const dlg = p.page.getByRole('dialog', { name: /wins|You settled the island/ });
    await expect(dlg).toBeVisible({ timeout: 15000 });
    await expect(dlg.getByText('Points', { exact: true })).toBeVisible();
    await expect(dlg.getByRole('img', { name: /Dice rolls:/ })).toBeVisible();
    await expect(dlg.getByText('Collected').first()).toBeVisible();
    await p.page.waitForTimeout(1500); // bars spring in
    await shot(p, `gameover-${p.mobile ? '390' : '1440'}`);
    // histogram sums to the number of rolls
    const label = await dlg.getByRole('img', { name: /Dice rolls:/ }).getAttribute('aria-label');
    const sum = [...label!.matchAll(/rolled (\d+) times/g)].reduce((s, m) => s + Number(m[1]), 0);
    expect(sum).toBe(v.diceHistory.length);
    // winner's total ≥ 3 in the table
    const totals = await dlg.locator('.ptable__total').allTextContents();
    expect(Math.max(...totals.map(Number))).toBeGreaterThanOrEqual(3);
  }
  // only the host can rematch
  await expect(guest.page.getByText('The host can start a rematch')).toBeVisible();
  await host.page.getByRole('button', { name: 'Rematch' }).click();
  for (const p of all) await expect(p.page.getByText('Table rules')).toBeVisible({ timeout: 10000 });
  await expect(guest.page.getByRole('group', { name: 'Points to win' }).locator('output')).toHaveText('3');
  await expect(guest.page.getByRole('switch', { name: 'Hide bank cards' })).toHaveAttribute('aria-checked', 'true');
  await readyUp(guest);
  await startGame(host, all);
  expect((await view(guest)).phase).toBe('setup');
  await shot(guest, 'rematch-started-390');
  for (const p of all) {
    expect.soft(leaks(p), `${p.name} hidden-info leaks`).toEqual([]);
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
  await closeAll(all);
});

/** Classic: drive turns, rolling ourselves so hands can be checked at each seven. */
async function sevensLoop(all: P[], limit: number, onSeven: (ctx: { roller: P; counts: Record<string, number>; v: any }) => Promise<boolean>, maxRolls = 160) {
  await runBots(all, async () => (await view(all[0])).phase === 'preRoll', { timeout: 30000 });
  for (let r = 0; r < maxRolls; r++) {
    let roller: P | null = null;
    let before: any;
    for (let w = 0; w < 100 && !roller; w++) {
      for (const p of all) {
        const v = await view(p);
        if (v.phase === 'preRoll' && v.players[v.currentPlayer].id === v.me) {
          roller = p;
          before = v;
        }
      }
      if (!roller) {
        for (const p of all) await botStep(p, { build: false, trade: false, noRoll: true });
        await all[0].page.waitForTimeout(100);
      }
    }
    if (!roller) throw new Error('nobody to roll');
    const counts = Object.fromEntries(before.players.map((p: any) => [p.id, p.resourceCount]));
    await act(roller, { type: 'rollDice' });
    let v: any;
    await expect.poll(async () => ((v = await view(roller!)).diceHistory.length), { timeout: 10000 }).toBe(before.diceHistory.length + 1);
    const sum = v.diceHistory[v.diceHistory.length - 1];
    if (sum === 7) {
      for (const id of Object.keys(counts)) {
        const n = counts[id];
        const owe = v.pendingDiscards[id] ?? 0;
        expect(owe, `player ${id} holding ${n} with limit ${limit}`).toBe(n > limit ? Math.floor(n / 2) : 0);
      }
      if (await onSeven({ roller, counts, v })) return true;
    }
    // finish the turn (discards, bandit, end)
    for (let k = 0; k < 40; k++) {
      const vv = await view(all[0]);
      if (vv.phase === 'preRoll' && vv.turn > before.turn) break;
      for (const p of all) await botStep(p, { build: false, trade: false, noRoll: true });
      await all[0].page.waitForTimeout(80);
    }
  }
  return false;
}

test('F05: hand limit 9 — 8–9 cards keep their hand on a seven, more than 9 discard half; friendly bandit spares <3-point players', async ({ browser }) => {
  test.setTimeout(300_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo', 'Cy'], {
    configure: async (h) => {
      await stepTo(h, 'Hand limit', 9);
      await seg(h, 'Turn timer', 'Off');
      await toggle(h, 'Friendly bandit', true);
    },
  });
  let checkedRobber = false;
  let sawEdge = false;
  const done = await sevensLoop(all, 9, async ({ roller, counts, v }) => {
    if (Object.values(counts).some((n) => n === 8 || n === 9)) sawEdge = true;
    if (!checkedRobber) {
      // let discards finish, then count the bandit targets the roller is offered
      for (let k = 0; k < 30 && Object.keys((await view(roller)).pendingDiscards).length; k++) {
        for (const p of all) if (p !== roller) await botStep(p, { build: false, trade: false, noRoll: true });
        if ((await view(roller)).pendingDiscards[(await view(roller)).me]) await botStep(roller, { build: false, trade: false, noRoll: true });
        await roller.page.waitForTimeout(150);
      }
      const vv = await view(roller);
      if (vv.phase === 'moveRobber') {
        const me = vv.me;
        const opp = new Set(Object.entries(vv.buildings).filter(([, b]: any) => b.owner !== me).map(([id]) => Number(id)));
        const ok = vv.board.tiles.filter((t: any) => t.id !== vv.robber && !t.vertices.some((x: number) => opp.has(x)));
        await expect(roller.page.getByLabel(/^Move the bandit to/)).toHaveCount(ok.length, { timeout: 5000 });
        await shot(roller, 'friendly-bandit-targets-1440');
        checkedRobber = true;
      }
    }
    return sawEdge && checkedRobber;
  });
  expect(checkedRobber, 'saw a seven and checked bandit targets').toBe(true);
  if (!done) test.info().annotations.push({ type: 'note', description: 'no seven landed while someone held exactly 8–9 cards' });
  expect(sawEdge, 'a seven while someone held 8–9 cards').toBe(true);
  for (const p of all) {
    expect.soft(leaks(p)).toEqual([]);
    expect.soft(p.errors).toEqual([]);
  }
  await closeAll(all);
});

test('F05: default hand limit 7 and friendly bandit off — 8 cards discards 4, bandit may go anywhere', async ({ browser }) => {
  test.setTimeout(300_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo'], {
    configure: async (h) => {
      await seg(h, 'Turn timer', 'Off');
      await toggle(h, 'Friendly bandit', false);
    },
  });
  expect((await view(all[0])).settings.discardLimit).toBe(7);
  let checkedRobber = false;
  let sawDiscard = false;
  await sevensLoop(all, 7, async ({ roller, counts, v }) => {
    if (Object.values(counts).some((n) => n > 7)) {
      sawDiscard = true;
      // the owing player gets the discard dialog
      for (const p of all) {
        const me = (await view(p)).me;
        if (v.pendingDiscards[me]) {
          await expect(p.page.getByRole('dialog', { name: /Discard \d+ card/ })).toBeVisible();
          await shot(p, 'discard-dialog-1440');
          // pick via the steppers until the confirm button enables
          const dlg = p.page.getByRole('dialog', { name: /Discard/ });
          for (let i = 0; i < 30; i++) {
            const btn = dlg.getByRole('button', { name: 'Discard these' });
            if (await btn.isVisible().catch(() => false)) break;
            const more = dlg.getByRole('button', { name: /^More: Discard/ }).and(p.page.locator(':not([disabled])'));
            await more.first().click();
          }
          await dlg.getByRole('button', { name: 'Discard these' }).click();
          await expect(dlg).toBeHidden();
          expect((await view(p)).pendingDiscards[me]).toBeUndefined();
        }
      }
    }
    if (!checkedRobber) {
      for (let k = 0; k < 30 && Object.keys((await view(roller)).pendingDiscards).length; k++) {
        for (const p of all) await botStep(p, { build: false, trade: false, noRoll: true });
        await roller.page.waitForTimeout(150);
      }
      const vv = await view(roller);
      if (vv.phase === 'moveRobber') {
        await expect(roller.page.getByLabel(/^Move the bandit to/)).toHaveCount(vv.board.tiles.length - 1, { timeout: 5000 });
        checkedRobber = true;
      }
    }
    return sawDiscard && checkedRobber;
  });
  expect(checkedRobber).toBe(true);
  expect(sawDiscard, 'a seven while someone held 8+ cards').toBe(true);
  for (const p of all) expect.soft(p.errors).toEqual([]);
  await closeAll(all);
});
