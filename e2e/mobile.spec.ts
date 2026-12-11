// Layout + animation checks on a phone (390×844, touch) next to a desktop player.
import { test, expect, type Page } from '@playwright/test';
import { act, botStep, closeAll, runBots, seg, setupTable, shot, view, type P } from './helpers';

async function noHorizontalOverflow(page: Page) {
  const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(w.sw, 'page wider than the screen').toBeLessThanOrEqual(w.iw + 1);
}

/** Action-bar buttons: all on screen, none overlapping. */
async function toolbarFits(page: Page) {
  const boxes = await page.getByRole('toolbar', { name: 'Actions' }).getByRole('button').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { l: r.left, r: r.right, t: r.top, b: r.bottom, name: e.textContent };
    }),
  );
  const vw = await page.evaluate(() => window.innerWidth);
  const vh = await page.evaluate(() => window.innerHeight);
  for (const b of boxes) {
    expect(b.l, `${b.name} off-screen left`).toBeGreaterThanOrEqual(0);
    expect(b.r, `${b.name} off-screen right`).toBeLessThanOrEqual(vw + 0.5);
    expect(b.b, `${b.name} off-screen bottom`).toBeLessThanOrEqual(vh + 0.5);
    expect(b.r - b.l, `${b.name} touch target width`).toBeGreaterThanOrEqual(36);
  }
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const c = boxes[j];
      const overlap = Math.min(a.r, c.r) - Math.max(a.l, c.l) > 1 && Math.min(a.b, c.b) - Math.max(a.t, c.t) > 1;
      expect(overlap, `${a.name} overlaps ${c.name}`).toBe(false);
    }
}

test('phone: touch setup with confirm bar, build drop animation, dice roll animation, cards fly on production, sheets', async ({ browser }) => {
  test.setTimeout(240_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo'], { mobile: [true, false], configure: async (h) => seg(h, 'Turn timer', 'Off') });
  const [phone, desk] = all;
  await noHorizontalOverflow(phone.page);
  await toolbarFits(phone.page);

  // setup by touch: tap a glowing corner, confirm, then the road
  for (let k = 0; k < 4 && (await view(phone)).phase === 'setup'; k++) {
    const v = await view(phone);
    if (v.players[v.currentPlayer].id !== v.me) {
      await botStep(desk);
      await phone.page.waitForTimeout(300);
      continue;
    }
    const target = phone.page.getByLabel(v.setup.step === 'settlement' ? /^Build settlement/ : /^Build road/).first();
    await target.tap();
    const confirm = phone.page.getByRole('group', { name: 'Confirm placement' });
    await expect(confirm).toBeVisible();
    if (k === 0) await shot(phone, 'phone-confirm-bar-390');
    await confirm.getByRole('button').last().tap();
    await expect(phone.page.locator('.drop')).not.toHaveCount(0, { timeout: 1500 }); // piece drops in
    if (k === 0) await shot(phone, 'phone-drop-anim-390');
    await phone.page.waitForTimeout(400);
  }
  await runBots(all, async () => (await view(phone)).phase === 'preRoll', { timeout: 60000 });

  // roll on the phone (tap), screenshot ~300 ms in; then wait for production flights on someone's screen
  let sawRoll = false;
  let sawFlight = false;
  for (let turn = 0; turn < 16 && !(sawRoll && sawFlight); turn++) {
    const v = await view(phone);
    const mine = v.players[v.currentPlayer].id === v.me && v.phase === 'preRoll';
    const roller = mine ? phone : desk;
    if ((await view(roller)).phase !== 'preRoll') {
      await botStep(roller, { build: false });
      continue;
    }
    if (roller === phone) await phone.page.getByRole('button', { name: 'Roll', exact: true }).tap();
    else await desk.page.getByRole('button', { name: 'Roll', exact: true }).click();
    await roller.page.waitForTimeout(300);
    if (await roller.page.locator('.dice-tray.is-rolling').count()) {
      if (!sawRoll) await shot(roller, `anim-roll-300ms-${roller.mobile ? '390' : '1440'}`);
      sawRoll = true;
    }
    // flights start ~1.1 s after the roll (dice, then tiles glow, then cards fly)
    for (let i = 0; i < 20 && !sawFlight; i++) {
      for (const p of all) {
        if (await p.page.locator('.flight').count()) {
          sawFlight = true;
          await shot(p, `anim-production-flight-${p.mobile ? '390' : '1440'}`);
          break;
        }
      }
      await phone.page.waitForTimeout(100);
    }
    await runBots(all, async () => {
      const x = await view(phone);
      return x.phase === 'preRoll' && x.turn > v.turn;
    }, { bot: () => ({ build: false }) });
  }
  expect(sawRoll, 'dice tumble visible 300 ms after rolling').toBe(true);
  expect(sawFlight, 'resource cards fly on production').toBe(true);

  // trade sheet and log sheet on the phone, after they finish sliding in
  await runBots(all, async () => {
    const x = await view(phone);
    return x.phase === 'main' && x.players[x.currentPlayer].id === x.me && Object.values(x.hand.resources).some((n: any) => n > 0);
  }, { bot: (p) => (p === phone ? { build: false, noEnd: true } : { build: false }) });
  await phone.page.getByRole('toolbar', { name: 'Actions' }).getByRole('button', { name: 'Trade' }).tap();
  const sheet = phone.page.getByRole('dialog', { name: 'Trade' });
  await expect(sheet).toBeVisible();
  await phone.page.waitForTimeout(700);
  await shot(phone, 'phone-trade-sheet-390');
  const box = await sheet.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toBeHidden();
  await phone.page.getByRole('button', { name: /Log and chat/ }).tap();
  await phone.page.waitForTimeout(700);
  await shot(phone, 'phone-log-sheet-390');
  await phone.page.getByRole('dialog', { name: 'Table talk' }).getByRole('button', { name: 'Close' }).tap();
  await noHorizontalOverflow(phone.page);
  await toolbarFits(phone.page);
  await toolbarFits(desk.page);
  await act(phone, { type: 'endTurn' });
  for (const p of all) expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  await closeAll(all);
});

test('phone landscape and desktop layouts: board, hand, actions visible without overlap (5-player strip)', async ({ browser }) => {
  test.setTimeout(200_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo', 'Cy', 'Di', 'Ed'], {
    mobile: [false, true, false, false, false],
    configure: async (h) => {
      await seg(h, 'Map', 'Big');
      await seg(h, 'Seats', '5');
      await seg(h, 'Turn timer', 'Off');
    },
  });
  await runBots(all, async () => (await view(all[0])).phase === 'preRoll', { timeout: 90000 });
  const phone = all[1];
  await noHorizontalOverflow(phone.page);
  await toolbarFits(phone.page);
  await shot(phone, 'phone-5p-strip-390');
  await phone.page.setViewportSize({ width: 844, height: 390 });
  await phone.page.waitForTimeout(600);
  await noHorizontalOverflow(phone.page);
  await toolbarFits(phone.page);
  await shot(phone, 'phone-landscape-844');
  await toolbarFits(all[0].page);
  await shot(all[0], 'desktop-5p-1440');
  for (const p of all) expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  await closeAll(all);
});

void ({} as P);
