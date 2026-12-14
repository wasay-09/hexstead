import { test, expect, type Page, type Browser } from '@playwright/test';

const SHOTS = 'replica/clone-screens/e2e';

async function newPlayer(browser: Browser, name: string, mobile = false) {
  const ctx = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } },
  );
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.getByPlaceholder('e.g. Juniper').fill(name);
  return { page, errors, name, mobile };
}

type P = Awaited<ReturnType<typeof newPlayer>>;

/** Click a board target; on touch a confirm bar may need confirming. */
async function placeOn(p: P, label: RegExp) {
  const t = p.page.getByLabel(label).first();
  // Bounded: a server update can re-render the target mid-click (seen over real network latency);
  // without a timeout the click retries forever. The caller's loop re-checks the game state anyway.
  await t.click({ force: true, timeout: 10_000 }).catch(() => {});
  const confirm = p.page.getByRole('group', { name: 'Confirm placement' }).getByRole('button').first();
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
}

async function whoHas(players: P[], label: RegExp, timeout = 15000): Promise<P> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const p of players) if ((await p.page.getByLabel(label).count()) > 0) return p;
    await players[0].page.waitForTimeout(150);
  }
  throw new Error(`nobody has ${label}`);
}

test('three browsers: create room, settings, join, start, full setup, turns', async ({ browser }) => {
  const host = await newPlayer(browser, 'Ada');
  const g1 = await newPlayer(browser, 'Bo', true);
  const g2 = await newPlayer(browser, 'Cy');

  await host.page.locator('.modecard--classic').click();
  await host.page.waitForURL(/\/room\/[A-Z0-9]{5}/);
  const code = host.page.url().split('/room/')[1].slice(0, 5);

  // host changes settings: points 8, hand limit 9, random dice, timer off
  await host.page.getByRole('button', { name: /Turn timer/i }).first().isVisible().catch(() => {});
  await host.page.getByRole('radio', { name: 'Off' }).click().catch(async () => host.page.getByText('Off', { exact: true }).click());

  for (const g of [g1, g2]) {
    await g.page.getByLabel('Room code').fill(code);
    await g.page.getByLabel('Room code').press('Enter');
    await g.page.waitForURL(/\/room\//);
    await g.page.getByRole('button', { name: /I'm ready/ }).click();
  }
  await host.page.screenshot({ path: `${SHOTS}/lobby-host.png` });
  await g1.page.screenshot({ path: `${SHOTS}/lobby-guest-mobile.png` });
  await expect(host.page.getByRole('button', { name: /Start game/ })).toBeEnabled({ timeout: 10000 });
  await host.page.getByRole('button', { name: /Start game/ }).click();

  const all = [host, g1, g2];
  // Setup: 6 placements (settlement + road each)
  for (let i = 0; i < 6; i++) {
    const p = await whoHas(all, /^Build settlement/);
    await placeOn(p, /^Build settlement/);
    await expect(p.page.getByLabel(/^Build road/).first()).toBeVisible({ timeout: 10000 });
    await placeOn(p, /^Build road/);
    await p.page.waitForTimeout(400);
  }
  for (const p of all) await p.page.screenshot({ path: `${SHOTS}/after-setup-${p.name}.png` });

  // Turns: whoever has an enabled Roll rolls, handles discards/bandit/steal, ends turn.
  const rollBtn = (q: P) => q.page.getByRole('button', { name: 'Roll', exact: true });
  for (let turn = 0; turn < 8; turn++) {
    let roller: P | null = null;
    for (let w = 0; w < 40 && !roller; w++) {
      for (const q of all) if ((await rollBtn(q).count()) && (await rollBtn(q).isEnabled())) roller = q;
      if (!roller) await host.page.waitForTimeout(250);
    }
    expect(roller, `turn ${turn}: someone can roll`).not.toBeNull();
    await rollBtn(roller!).click();
    await roller!.page.waitForTimeout(1800);
    if (turn < 3) await roller!.page.screenshot({ path: `${SHOTS}/turn${turn}-${roller!.name}.png` });
    // resolve a seven: discards (anyone), bandit, steal
    for (let k = 0; k < 20; k++) {
      let did = false;
      for (const q of all) {
        const dlg = q.page.getByRole('dialog');
        if (await dlg.isVisible().catch(() => false)) {
          await q.page.screenshot({ path: `${SHOTS}/dialog-t${turn}-${q.name}.png` });
          did = true;
          // discard dialog: click cards until the confirm button enables, then confirm
          const confirm = dlg.getByRole('button', { name: /discard|confirm|steal|take/i }).last();
          for (let c = 0; c < 15 && !(await confirm.isEnabled().catch(() => false)); c++) {
            // Only "More: …" steppers (clicking any enabled button would undo with "Fewer" and loop).
            const cards = dlg.locator('button:not([disabled])[aria-label^="More"], button:not([disabled]):not([aria-label])');
            const n = await cards.count();
            if (!n) break;
            await cards.first().click();
          }
          if (await confirm.isEnabled().catch(() => false)) await confirm.click();
          await q.page.waitForTimeout(400);
        }
      }
      if ((await roller!.page.getByLabel(/^Move the bandit/).count()) > 0) {
        await roller!.page.screenshot({ path: `${SHOTS}/bandit-t${turn}.png` });
        await placeOn(roller!, /^Move the bandit/);
        await roller!.page.waitForTimeout(800);
        did = true;
      }
      if (!did) break;
    }
    const end = roller!.page.getByRole('button', { name: 'End turn', exact: true });
    await expect(end).toBeEnabled({ timeout: 10000 });
    await end.click();
    await roller!.page.waitForTimeout(500);
  }
  for (const p of all) {
    await p.page.screenshot({ path: `${SHOTS}/final-${p.name}.png` });
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
});
