// F06: player trades between two real players (desktop host + phone guest),
// and bank/harbour trades — all through the UI.
import { test, expect } from '@playwright/test';
import { act, botStep, closeAll, leaks, seg, setupTable, shot, view, type P } from './helpers';

const RES = ['brick', 'lumber', 'wool', 'grain', 'ore'] as const;
const LABEL: Record<string, string> = { brick: 'Brick', lumber: 'Timber', wool: 'Wool', grain: 'Grain', ore: 'Ore' };

/** Play turns (no building) until it's `who`'s main phase and `ok(hostHand, guestHand)` holds. */
async function playUntil(all: P[], who: P, ok: (mine: any, theirs: any, v: any) => boolean, timeout = 120000) {
  const end = Date.now() + timeout;
  const other = all.find((p) => p !== who)!;
  while (Date.now() < end) {
    const v = await view(who);
    if (v.phase === 'main' && v.players[v.currentPlayer].id === v.me && !Object.keys(v.pendingDiscards).length) {
      const theirs = await view(other);
      if (ok(v.hand.resources, theirs.hand.resources, v)) return;
      await act(who, { type: 'endTurn' });
      await who.page.waitForTimeout(250);
      continue;
    }
    await botStep(who, { build: false, trade: false, noEnd: true });
    await botStep(other, { build: false, trade: false });
    await who.page.waitForTimeout(120);
  }
  throw new Error('trade preconditions never met');
}

function pickPair(mine: any, theirs: any): [string, string] | null {
  for (const a of RES) for (const b of RES) if (a !== b && mine[a] >= 1 && theirs[b] >= 2 && mine[b] >= 0) return [a, b];
  return null;
}

async function compose(p: P, give: string, get: string) {
  await p.page.getByRole('toolbar', { name: 'Actions' }).getByRole('button', { name: 'Trade' }).click();
  const dlg = p.page.getByRole('dialog', { name: 'Trade' });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('radiogroup', { name: 'Trade with' }).getByRole('radio', { name: /Players/ }).click();
  await expect(dlg.getByRole('radiogroup', { name: 'Trade with' }).getByRole('radio', { name: /Players/ })).toHaveAttribute('aria-checked', 'true');
  await dlg.getByRole('group', { name: 'Offer' }).getByRole('button', { name: new RegExp(`^Offer: ${LABEL[give]}`) }).click();
  await dlg.getByRole('group', { name: 'Ask for' }).getByRole('button', { name: new RegExp(`^Ask for: ${LABEL[get]}`) }).click();
  return dlg;
}

test('F06: offer → decline; offer → counter → accept counter; offer → accept → confirm; withdraw; bank trade', async ({ browser }) => {
  test.setTimeout(300_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo'], { mobile: [false, true], configure: async (h) => seg(h, 'Turn timer', 'Off') });
  const [host, guest] = all;
  await playUntil(all, host, (m, t) => !!pickPair(m, t) && RES.reduce((s, r) => s + m[r], 0) >= 2);

  // guest can't open trades on someone else's turn (classic)
  await expect(guest.page.getByRole('toolbar', { name: 'Actions' }).getByRole('button', { name: 'Trade' })).toBeDisabled();

  // ── 1. offer → decline → offer closes ──
  let v = await view(host);
  let [a, b] = pickPair(v.hand.resources, (await view(guest)).hand.resources)!;
  let dlg = await compose(host, a, b);
  await shot(host, 'trade-composer-1440');
  await dlg.getByRole('button', { name: 'Offer to Bo' }).click();
  await expect(dlg).toBeHidden();
  const offers = guest.page.getByRole('list', { name: 'Trade offers' });
  const card = offers.getByRole('listitem').filter({ hasText: 'Ada' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Accept' })).toBeEnabled();
  await shot(guest, 'trade-offer-received-390');
  await card.getByRole('button', { name: 'Decline' }).click();
  await expect(card).toBeHidden();
  await expect(host.page.getByRole('list', { name: 'Trade offers' }).getByText('Your offer')).toHaveCount(0, { timeout: 5000 });
  expect((await view(host)).trades).toHaveLength(0);

  // ── 2. offer → counter → host accepts counter (completes at once) ──
  v = await view(host);
  const g0 = (await view(guest)).hand.resources;
  [a, b] = pickPair(v.hand.resources, g0)!;
  const h0 = v.hand.resources;
  dlg = await compose(host, a, b);
  await dlg.getByRole('button', { name: 'Offer to Bo' }).click();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Counter' }).click();
  const sheet = guest.page.getByRole('dialog', { name: 'Counter-offer' });
  await expect(sheet).toBeVisible();
  // counter asks for one more of `a`? no: keep it simple — 1 b for 1 a (swapped), but ask for nothing extra
  await expect(sheet.getByRole('button', { name: 'Send counter-offer' })).toBeEnabled();
  await shot(guest, 'trade-counter-sheet-390');
  await sheet.getByRole('button', { name: 'Send counter-offer' }).click();
  await expect(sheet).toBeHidden();
  // the counter shows up inside the host's own offer card, on Bo's row
  const counter = host.page.getByRole('list', { name: 'Trade offers' }).getByLabel('Counter-offer from Bo');
  await expect(counter).toBeVisible();
  await expect(host.page.getByRole('list', { name: 'Trade offers' }).getByRole('listitem').filter({ hasText: 'Your offer' }).getByText('Countered')).toBeVisible();
  await shot(host, 'trade-counter-received-1440');
  await counter.getByRole('button', { name: 'Accept counter' }).click();
  await expect(counter).toBeHidden();
  await expect.poll(async () => (await view(host)).hand.resources[b]).toBe(h0[b] + 1);
  let h1 = (await view(host)).hand.resources;
  let g1 = (await view(guest)).hand.resources;
  expect(h1[a]).toBe(h0[a] - 1);
  expect(g1[a]).toBe(g0[a] + 1);
  expect(g1[b]).toBe(g0[b] - 1);
  // the original offer stays open → withdraw it; guest's card disappears
  const mine = host.page.getByRole('list', { name: 'Trade offers' }).getByRole('listitem').filter({ hasText: 'Your offer' });
  await expect(mine).toBeVisible();
  await mine.getByRole('button', { name: 'Withdraw' }).click();
  await expect(mine).toBeHidden();
  await expect(card).toBeHidden();

  // ── 3. offer → guest accepts → host confirms with "Trade" ──
  h1 = (await view(host)).hand.resources;
  g1 = (await view(guest)).hand.resources;
  const pair = pickPair(h1, g1) ?? (h1[b] >= 1 && g1[a] >= 1 ? [b, a] : null);
  test.skip(!pair, 'no tradable pair left after the counter');
  [a, b] = pair as [string, string];
  dlg = await compose(host, a, b);
  await dlg.getByRole('button', { name: 'Offer to Bo' }).click();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(card.getByText(/You accepted\. Ada picks/)).toBeVisible();
  const resp = host.page.getByRole('list', { name: 'Trade offers' }).getByRole('listitem').filter({ hasText: 'Your offer' });
  await expect(resp.getByText('Accepted', { exact: true })).toBeVisible();
  await expect(host.page.getByRole('list', { name: 'Players' }).getByLabel('accepted your offer')).toBeVisible();
  await shot(host, 'trade-accepted-1440');
  await resp.getByRole('button', { name: 'Trade with Bo' }).click();
  await expect(resp).toBeHidden();
  await expect.poll(async () => (await view(guest)).hand.resources[a]).toBe(g1[a] + 1);
  expect((await view(host)).hand.resources[b]).toBe(h1[b] + 1);
  const go = (await view(host)).log.filter((l: any) => l.event.type === 'tradeCompleted');
  expect(go.length).toBe(2);

  // ── 4. bank trade through the UI ──
  await act(host, { type: 'endTurn' });
  await playUntil(all, host, (m, _t, vv) => {
    const r = Object.fromEntries(RES.map((x) => [x, 4]));
    void vv;
    return RES.some((x) => m[x] >= r[x]);
  });
  v = await view(host);
  const ratios = await host.page.evaluate(async () => {
    const { net, E } = await (window as any).__hx();
    return E.tradeRatios(net.state.view, net.state.view.me);
  });
  const give = RES.find((r) => v.hand.resources[r] >= ratios[r])!;
  const get = RES.find((r) => r !== give && v.bank[r] > 0)!;
  await host.page.getByRole('toolbar', { name: 'Actions' }).getByRole('button', { name: 'Trade' }).click();
  dlg = host.page.getByRole('dialog', { name: 'Trade' });
  await dlg.getByRole('radiogroup', { name: 'Trade with' }).getByRole('radio', { name: /Bank/ }).click();
  await expect(dlg.getByRole('radiogroup', { name: 'Trade with' }).getByRole('radio', { name: /Bank/ })).toHaveAttribute('aria-checked', 'true');
  // the best ratio is printed on every give chip, and chips you can't pay for are disabled
  for (const r of RES) {
    const chip = dlg.getByRole('group', { name: 'Give to the bank' }).getByRole('button', { name: new RegExp(`^Give to the bank: ${LABEL[r]}`) });
    await expect(chip).toContainText(`${ratios[r]}:1`);
    if (v.hand.resources[r] < ratios[r]) await expect(chip).toBeDisabled();
  }
  await dlg.getByRole('group', { name: 'Give to the bank' }).getByRole('button', { name: new RegExp(`^Give to the bank: ${LABEL[give]}`) }).click();
  await dlg.getByRole('group', { name: 'Take from the bank' }).getByRole('button', { name: new RegExp(`^Take from the bank: ${LABEL[get]}`) }).click();
  await shot(host, 'trade-bank-1440');
  await dlg.getByRole('button', { name: 'Trade with the bank' }).click();
  await expect.poll(async () => (await view(host)).hand.resources[give]).toBe(v.hand.resources[give] - ratios[give]);
  await expect(host.page.getByRole('list', { name: 'Trade activity' }).getByText(/Bank trade/)).toBeVisible();
  expect((await view(host)).hand.resources[get]).toBe(v.hand.resources[get] + 1);
  expect((await view(guest)).bank[give]).toBe(v.bank[give] + ratios[give]);

  for (const p of all) {
    expect.soft(leaks(p), `${p.name} leaks`).toEqual([]);
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
  await closeAll(all);
});

/** Like playUntil, but checks every seat's view (index 0 = `who`). */
async function playUntilAll(all: P[], who: P, ok: (vs: any[]) => boolean, timeout = 200000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await view(who);
    if (v && v.phase === 'main' && v.players[v.currentPlayer].id === v.me && !Object.keys(v.pendingDiscards).length) {
      const vs = await Promise.all(all.map(view));
      if (vs.every(Boolean) && ok(vs)) return;
      await act(who, { type: 'endTurn' });
      await who.page.waitForTimeout(250);
      continue;
    }
    for (const p of all) await botStep(p, p === who ? { build: false, trade: false, noEnd: true } : { build: false, trade: false });
    await who.page.waitForTimeout(100);
  }
  throw new Error('trade preconditions never met');
}

test('F06b: offer to everyone — live statuses, two acceptors, the offerer picks the second one', async ({ browser }) => {
  test.setTimeout(300_000);
  const { all } = await setupTable(browser, ['Ada', 'Bo', 'Cy', 'Di'], { mobile: [false, false, true, false], configure: async (h) => seg(h, 'Turn timer', 'Off') });
  const [ada, bo, cy, di] = all;
  let a = '';
  let b = '';
  await playUntilAll(all, ada, (vs) => {
    for (const x of RES) for (const y of RES) if (x !== y && vs[0].hand.resources[x] >= 1 && vs[1].hand.resources[y] >= 1 && vs[2].hand.resources[y] >= 1) [a, b] = [x, y];
    return !!a;
  });
  const h0 = (await view(ada)).hand.resources;
  const b0 = (await view(bo)).hand.resources;
  const c0 = (await view(cy)).hand.resources;

  // tapping a card in the hand opens the bench with that card already offered
  await ada.page.getByRole('button', { name: new RegExp(`^Offer: ${LABEL[a]} from your hand`) }).click();
  const bench = ada.page.getByRole('dialog', { name: 'Trade' });
  await expect(bench).toBeVisible();
  await expect(bench.getByRole('group', { name: 'Offer' }).getByRole('button', { name: new RegExp(`^Offer: ${LABEL[a]}, 1 picked`) })).toBeVisible();
  await bench.getByRole('group', { name: 'Ask for' }).getByRole('button', { name: new RegExp(`^Ask for: ${LABEL[b]}`) }).click();
  // everyone is selected by default
  for (const n of ['Bo', 'Cy', 'Di']) await expect(bench.getByRole('button', { name: `Send to ${n}` })).toHaveAttribute('aria-pressed', 'true');
  await bench.getByRole('button', { name: 'Offer to everyone' }).click();
  await expect(bench).toBeHidden();

  const mine = ada.page.getByRole('list', { name: 'Trade offers' }).getByRole('listitem').filter({ hasText: 'Your offer' });
  const row = (n: string) => mine.getByRole('list', { name: 'Responses' }).getByRole('listitem').filter({ hasText: n });
  for (const n of ['Bo', 'Cy', 'Di']) await expect(row(n).getByText('Thinking')).toBeVisible();
  const players = ada.page.getByRole('list', { name: 'Players' });
  await expect(players.getByLabel('is thinking about your offer')).toHaveCount(3);

  const incoming = (p: P) => p.page.getByRole('list', { name: 'Trade offers' }).getByRole('listitem').filter({ hasText: 'Ada' });
  await expect(incoming(cy).getByText('You get')).toBeVisible();
  await shot(cy, 'trade-incoming-390');
  await incoming(bo).getByRole('button', { name: 'Accept' }).click();
  await expect(row('Bo').getByText('Accepted', { exact: true })).toBeVisible();
  await expect(row('Cy').getByText('Thinking')).toBeVisible();
  await incoming(cy).getByRole('button', { name: 'Accept' }).tap();
  await incoming(di).getByRole('button', { name: 'Decline' }).click();
  await expect(row('Cy').getByText('Accepted', { exact: true })).toBeVisible();
  await expect(row('Di').getByText('Declined')).toBeVisible();
  await expect(players.getByLabel('accepted your offer')).toHaveCount(2);
  await expect(players.getByLabel('declined your offer')).toHaveCount(1);
  // Di's card is gone (classic keeps a quiet "declined" line with a way back)
  await expect(incoming(di)).toHaveCount(0);
  await expect(di.page.getByRole('list', { name: 'Trade activity' }).getByRole('button', { name: 'Accept after all' })).toBeVisible();
  await expect(row('Bo').getByRole('button', { name: 'Trade with Bo' })).toBeEnabled();
  await expect(row('Di').getByRole('button')).toHaveCount(0);
  await shot(ada, 'trade-two-acceptors-1440');

  // pick the second acceptor
  await row('Cy').getByRole('button', { name: 'Trade with Cy' }).click();
  await expect(mine).toHaveCount(0);
  await expect.poll(async () => (await view(cy)).hand.resources[a]).toBe(c0[a] + 1);
  expect((await view(cy)).hand.resources[b]).toBe(c0[b] - 1);
  expect((await view(ada)).hand.resources[b]).toBe(h0[b] + 1);
  expect((await view(bo)).hand.resources).toEqual(b0);
  await expect(incoming(bo)).toHaveCount(0);
  await expect(cy.page.getByRole('list', { name: 'Trade activity' }).getByText(/Traded with/)).toBeVisible();
  await expect(players.getByLabel(/your offer/)).toHaveCount(0);

  for (const p of all) {
    expect.soft(leaks(p), `${p.name} leaks`).toEqual([]);
    expect.soft(p.errors, `${p.name} console errors`).toEqual([]);
  }
  await closeAll(all);
});
