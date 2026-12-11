// F07: every development card, played through the UI, in the hot-seat sandbox
// (real engine in the tab). The sandbox's dev-only hook hands out cards so each
// state is reached in seconds; everything after the hand-out is real UI + engine.
import { test, expect, type Page } from '@playwright/test';
import { newPlayer, closeAll, shot, SHOTS, type P } from './helpers';

type Fn = (s: any, a: any) => void;

async function patch(page: Page, body: Fn, arg?: unknown) {
  await page.evaluate(
    ([src, a]) => {
      const sb = (window as any).__sandbox;
      const s = structuredClone(sb.state);
      new Function(`return ${src}`)()(s, a);
      sb.debugSetState(s);
    },
    [body.toString(), arg] as const,
  );
}
const state = (page: Page) => page.evaluate(() => structuredClone((window as any).__sandbox.state));
const seat = (page: Page) => page.evaluate(() => (window as any).__sandbox.seat as string);

async function openSandbox(p: P, q = 'players=3&mode=classic&seed=4242') {
  await p.page.goto(`/sandbox?${q}`);
  await expect(p.page.getByRole('toolbar', { name: 'Actions' })).toBeVisible();
  await p.page.waitForFunction(() => !!(window as any).__sandbox);
  // engine finishes setup
  await p.page.evaluate(() => {
    const sb = (window as any).__sandbox;
    for (let i = 0; i < 60 && sb.state.phase === 'setup'; i++) sb.autoStep();
  });
  expect((await state(p.page)).phase).toBe('preRoll');
  await p.page.waitForTimeout(600);
}

/** Give the current player cards/resources; keep deck totals consistent. */
const handOut: Fn = (s, a) => {
  const me = s.players[s.currentPlayer];
  for (const c of a.cards ?? []) {
    const i = s.devDeck.indexOf(c);
    if (i >= 0) s.devDeck.splice(i, 1);
    me.devCards.push(c);
  }
  for (const [r, n] of Object.entries(a.res ?? {})) {
    me.resources[r] += n as number;
    s.bank[r] -= n as number;
  }
  if (a.knights != null) me.playedKnights = a.knights;
  if (a.others) for (const p of s.players) if (p.id !== me.id) for (const [r, n] of Object.entries(a.others)) { p.resources[r] += n as number; s.bank[r] -= n as number; }
  if (a.settings) Object.assign(s.settings, a.settings);
};

async function playCard(page: Page, label: string) {
  await page.getByRole('list', { name: 'Your development cards' }).getByRole('button', { name: new RegExp(`^${label}`) }).click();
  const dlg = page.getByRole('dialog', { name: label });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: `Play ${label}` }).click();
  await expect(page.getByRole('button', { name: `Play ${label}` })).toHaveCount(0);
  // cards that go straight to the board: wait until the dialog scrim is gone before tapping tiles
  if (label === 'Ranger' || label === 'Trailblazer') await expect(page.locator('.scrim')).toHaveCount(0);
}

/** Move to the next turn: roll (resolving a seven with the engine), end the turn. */
async function nextTurn(page: Page) {
  const t = (await state(page)).turn;
  await page.evaluate(async (turn) => {
    const sb = (window as any).__sandbox;
    for (let i = 0; i < 40 && sb.state.turn === turn; i++) sb.autoStep();
  }, t);
  await page.waitForTimeout(800);
}

test('F07: buy a card; Ranger before rolling → bandit → steal → back to roll; Largest Patrol; one card per turn', async ({ browser }) => {
  const p = await newPlayer(browser, 'x', { goto: '/' });
  await openSandbox(p);
  const page = p.page;
  const s0 = await state(page);
  const meId = s0.players[s0.currentPlayer].id;
  expect(await seat(page)).toBe(meId);
  await patch(page, handOut, { cards: ['knight', 'knight'], res: { wool: 2, grain: 2, ore: 2 }, knights: 2, others: { brick: 2, ore: 1 }, settings: { friendlyRobber: false } });
  await page.waitForTimeout(300);
  await expect(page.getByRole('list', { name: 'Your development cards' }).getByRole('button', { name: /^Ranger, 2 cards, playable/ })).toBeVisible();
  await shot(p, 'dev-hand-1440');

  // knight before rolling
  await playCard(page, 'Ranger');
  await expect(page.locator('.devshow')).toBeVisible({ timeout: 1000 });
  await page.waitForTimeout(250);
  await shot(p, 'dev-knight-anim-1440');
  // bandit: choose a tile next to an opponent with cards
  const pick = await page.evaluate(async () => {
    const sb = (window as any).__sandbox;
    const E = await (window as any).__imp('/src/game/engine.ts');
    const v = sb.getView();
    const tiles = E.legalRobberTiles(v, v.me);
    const i = tiles.findIndex((t: number) => E.robberCandidates(v, v.me, t).length > 0);
    return { i, n: tiles.length, cands: i >= 0 ? E.robberCandidates(v, v.me, tiles[i]) : [] };
  });
  expect(pick.i).toBeGreaterThanOrEqual(0);
  await expect(page.getByLabel(/^Move the bandit to/)).toHaveCount(pick.n);
  const handBefore = (await state(page)).players.find((x: any) => x.id === meId).resources;
  await page.getByLabel(/^Move the bandit to/).nth(pick.i).click();
  if (pick.cands.length > 1) {
    const dlg = page.getByRole('dialog', { name: 'Who do you rob?' });
    await expect(dlg).toBeVisible();
    await shot(p, 'dev-steal-dialog-1440');
    await dlg.getByRole('button').first().click();
  }
  await expect.poll(async () => (await state(page)).phase).toBe('preRoll');
  const s1 = await state(page);
  const me1 = s1.players.find((x: any) => x.id === meId);
  expect(Object.values(me1.resources).reduce((a: number, b: any) => a + b, 0)).toBe(Object.values(handBefore).reduce((a: number, b: any) => a + b, 0) + 1);
  expect(me1.playedKnights).toBe(3);
  expect(me1.hasLargestArmy).toBe(true);
  await expect(page.getByRole('list', { name: 'Players' }).getByText('Largest Patrol')).toBeVisible();
  // one card per turn: the second knight is not playable now
  await page.getByRole('list', { name: 'Your development cards' }).getByRole('button', { name: /^Ranger/ }).click();
  await expect(page.getByRole('dialog', { name: 'Ranger' }).getByRole('button', { name: 'Play Ranger' })).toBeDisabled();
  await expect(page.getByRole('dialog', { name: 'Ranger' }).getByText('One development card per turn.')).toBeVisible();
  await page.getByRole('dialog', { name: 'Ranger' }).getByRole('button', { name: 'Close' }).click();

  // roll is available again (knight was played before rolling)
  await expect(page.getByRole('button', { name: 'Roll', exact: true })).toBeEnabled();
  // let the steal / award animations finish (a newer action fast-forwards running ones by design)
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Roll', exact: true }).click();
  // dice animation is running ~300 ms after the click
  await page.waitForTimeout(300);
  await expect(page.locator('.dice-tray.is-rolling')).toHaveCount(1);
  await shot(p, 'anim-dice-300ms-1440');
  // resolve a seven if it came up
  await page.evaluate(() => {
    const sb = (window as any).__sandbox;
    for (let i = 0; i < 20 && sb.state.phase !== 'main'; i++) sb.autoStep();
  });
  await page.evaluate(() => ((window as any).__sandbox.follow = false));
  await page.evaluate((id) => (window as any).__sandbox.setSeat(id), meId);
  await page.waitForTimeout(1500);

  // buy a card: it flies from the deck and is marked new / not playable this turn
  const deck = (await state(page)).devDeck.length;
  await patch(page, handOut, { res: { wool: 1, grain: 1, ore: 1 } });
  await page.getByRole('toolbar', { name: 'Actions' }).getByRole('button', { name: 'Card' }).click();
  await expect(page.locator('.flight')).not.toHaveCount(0, { timeout: 1000 });
  await shot(p, 'anim-devbuy-flight-1440');
  const s2 = await state(page);
  expect(s2.devDeck.length).toBe(deck - 1);
  const bought = s2.players.find((x: any) => x.id === meId).devCardsBoughtThisTurn;
  expect(bought).toHaveLength(1);
  await page.waitForTimeout(1200);
  if (bought[0] !== 'victoryPoint' && bought[0] !== 'knight') {
    await expect(page.getByRole('list', { name: 'Your development cards' }).getByRole('button', { name: /bought this turn/ })).toBeVisible();
  }
  // other players only see a count
  const other = s2.players.find((x: any) => x.id !== meId).id;
  await page.evaluate((id) => (window as any).__sandbox.setSeat(id), other);
  const otherView = await page.evaluate(() => (window as any).__sandbox.getView());
  expect(otherView.players.find((x: any) => x.id === meId).devCardCount).toBe(1 + bought.length);
  expect(JSON.stringify(otherView.log.slice(-5))).not.toContain(`"card":"${bought[0]}"`);
  expect.soft(p.errors).toEqual([]);
  await closeAll([p]);
});

test('F07: Trailblazer (2 free roads), Good Harvest (2 from bank), Corner the Market (monopoly)', async ({ browser }) => {
  const p = await newPlayer(browser, 'x', { goto: '/' });
  await openSandbox(p, 'players=3&mode=classic&seed=777');
  const page = p.page;
  let s = await state(page);
  let meId = s.players[s.currentPlayer].id;

  // ── Road Building ──
  await patch(page, handOut, { cards: ['roadBuilding'] });
  const roads0 = Object.keys(s.roads).length;
  const res0 = s.players.find((x: any) => x.id === meId).resources;
  await playCard(page, 'Trailblazer');
  await expect(page.locator('.devshow')).toBeVisible({ timeout: 1000 });
  for (let i = 0; i < 2; i++) {
    const t = page.getByLabel(/^Build road/).first();
    await expect(t).toBeVisible();
    if (i === 0) await shot(p, 'dev-roadbuilding-targets-1440');
    await t.click();
    await page.waitForTimeout(400);
  }
  await expect.poll(async () => (await state(page)).phase).toBe('preRoll');
  s = await state(page);
  expect(Object.keys(s.roads).length).toBe(roads0 + 2);
  expect(s.players.find((x: any) => x.id === meId).resources).toEqual(res0);
  await expect(page.locator('.drop--road')).not.toHaveCount(0); // build animation class on fresh pieces

  // ── Year of Plenty (next turn, now in main after rolling) ──
  await nextTurn(page);
  s = await state(page);
  meId = s.players[s.currentPlayer].id;
  await page.evaluate((id) => {
    const sb = (window as any).__sandbox;
    sb.follow = false;
    sb.setSeat(id);
  }, meId);
  await patch(page, handOut, { cards: ['yearOfPlenty'] });
  await page.getByRole('button', { name: 'Roll', exact: true }).click();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const sb = (window as any).__sandbox;
    for (let i = 0; i < 20 && sb.state.phase !== 'main'; i++) sb.autoStep();
  });
  await page.evaluate((id) => (window as any).__sandbox.setSeat(id), meId);
  await page.waitForTimeout(1500);
  s = await state(page);
  const brick0 = s.players.find((x: any) => x.id === meId).resources.brick;
  const bank0 = s.bank.brick;
  await playCard(page, 'Good Harvest');
  const ydlg = page.getByRole('dialog', { name: 'Good Harvest' });
  await expect(ydlg).toBeVisible();
  await ydlg.getByRole('button', { name: 'Take Brick' }).click();
  await ydlg.getByRole('button', { name: 'Take Brick' }).click();
  await expect(ydlg.getByRole('button', { name: 'Take Brick' })).toBeDisabled(); // two picked
  await shot(p, 'dev-yop-dialog-1440');
  await ydlg.getByRole('button', { name: 'Take them' }).click();
  await expect.poll(async () => (await state(page)).players.find((x: any) => x.id === meId).resources.brick).toBe(brick0 + 2);
  expect((await state(page)).bank.brick).toBe(bank0 - 2);
  await page.waitForTimeout(1200);
  await expect(page.locator('.flight')).toHaveCount(0, { timeout: 3000 });

  // ── Monopoly (next turn) ──
  await nextTurn(page);
  s = await state(page);
  meId = s.players[s.currentPlayer].id;
  await page.evaluate((id) => (window as any).__sandbox.setSeat(id), meId);
  await patch(page, handOut, { cards: ['monopoly'], others: { ore: 2 } });
  s = await state(page);
  const oreOthers = s.players.filter((x: any) => x.id !== meId).reduce((a: number, x: any) => a + x.resources.ore, 0);
  const oreMine = s.players.find((x: any) => x.id === meId).resources.ore;
  expect(oreOthers).toBeGreaterThanOrEqual(4);
  await playCard(page, 'Corner the Market');
  const mdlg = page.getByRole('dialog', { name: 'Corner the Market' });
  await mdlg.getByRole('radio', { name: 'Ore' }).click();
  await mdlg.getByRole('button', { name: 'Collect all Ore' }).click();
  await page.waitForTimeout(250);
  await shot(p, 'dev-monopoly-anim-1440');
  await expect.poll(async () => (await state(page)).players.find((x: any) => x.id === meId).resources.ore).toBe(oreMine + oreOthers);
  expect((await state(page)).players.filter((x: any) => x.id !== meId).every((x: any) => x.resources.ore === 0)).toBe(true);
  expect.soft(p.errors).toEqual([]);
  await closeAll([p]);
});

test('F07/F11: Landmark (VP) card counts for its holder only, is revealed at game over; Longest Road award', async ({ browser }) => {
  const p = await newPlayer(browser, 'x', { goto: '/' });
  await openSandbox(p, 'players=3&mode=classic&seed=31337');
  const page = p.page;
  let s = await state(page);
  const meId = s.players[s.currentPlayer].id;
  await page.evaluate((id) => {
    const sb = (window as any).__sandbox;
    sb.follow = false;
    sb.setSeat(id);
  }, meId);
  await patch(page, handOut, { cards: ['victoryPoint'], res: { brick: 6, lumber: 6 } });
  await page.waitForTimeout(300);
  const myRow = page.getByRole('list', { name: 'Players' }).getByRole('listitem').filter({ hasText: 'you' });
  await expect(myRow.getByLabel('3 points including hidden landmarks')).toBeVisible();
  // an opponent sees 2 and no card type
  const opp = s.players.find((x: any) => x.id !== meId).id;
  await page.evaluate((id) => (window as any).__sandbox.setSeat(id), opp);
  const ov = await page.evaluate(() => (window as any).__sandbox.getView());
  expect(ov.players.find((x: any) => x.id === meId).publicVictoryPoints).toBe(2);
  expect(JSON.stringify(ov)).not.toContain('victoryPoint"');
  await page.evaluate((id) => (window as any).__sandbox.setSeat(id), meId);

  // Longest Road: lay roads that extend the longest path (roll first: building needs main)
  await page.getByRole('button', { name: 'Roll', exact: true }).click();
  await page.evaluate(() => {
    const sb = (window as any).__sandbox;
    for (let i = 0; i < 20 && sb.state.phase !== 'main'; i++) sb.autoStep();
  });
  await page.evaluate((id) => (window as any).__sandbox.setSeat(id), meId);
  await page.waitForTimeout(1200);
  for (let k = 0; k < 6; k++) {
    s = await state(page);
    if (s.players.find((x: any) => x.id === meId).hasLongestRoad) break;
    const idx = await page.evaluate(async () => {
      const sb = (window as any).__sandbox;
      const E = await (window as any).__imp('/src/game/engine.ts');
      const v = sb.getView();
      const edges = E.legalRoadEdges(v, v.me);
      let best = 0;
      let bestLen = -1;
      edges.forEach((e: number, i: number) => {
        const r = E.applyAction(sb.state, v.me, { type: 'placeRoad', edge: e });
        const len = r.ok ? r.state.players.find((x: any) => x.id === v.me).longestRoadLength : -1;
        if (len > bestLen) {
          bestLen = len;
          best = i;
        }
      });
      return best;
    });
    await page.getByRole('toolbar', { name: 'Actions' }).getByRole('button', { name: 'Road' }).click();
    await page.getByLabel(/^Build road/).nth(idx).click();
    await page.waitForTimeout(500);
  }
  s = await state(page);
  expect(s.players.find((x: any) => x.id === meId).hasLongestRoad).toBe(true);
  await expect(page.locator('.fx-banner').filter({ hasText: /Longest Road/ })).toBeVisible({ timeout: 2000 });
  await shot(p, 'anim-longest-road-1440');
  await expect(page.getByRole('list', { name: 'Players' }).getByText('Longest Road')).toBeVisible();

  // win: lower the target to my current total, then any action of mine ends the game
  s = await state(page);
  await patch(page, (st: any) => {
    st.settings.victoryPoints = 5;
  });
  await patch(page, handOut, { res: { brick: 1, lumber: 1 } });
  await page.getByRole('toolbar', { name: 'Actions' }).getByRole('button', { name: 'Road' }).click();
  await page.getByLabel(/^Build road/).first().click();
  await expect.poll(async () => (await state(page)).phase).toBe('gameOver');
  const over = page.getByRole('dialog', { name: /You settled the island/ });
  await expect(over).toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(1400);
  // my landmark is revealed in the table (col 3) for everyone
  const row = over.locator('tbody tr').filter({ hasText: 'You' });
  await expect(row.locator('td').nth(2)).toHaveText('1');
  await shot(p, 'dev-vp-gameover-1440');
  await page.evaluate((id) => (window as any).__sandbox.setSeat(id), opp);
  await page.waitForTimeout(500);
  const over2 = page.getByRole('dialog', { name: /wins/ });
  await expect(over2).toBeVisible();
  const winnerName = (await state(page)).players.find((x: any) => x.id === meId).name;
  await expect(over2.locator('tbody tr').filter({ hasText: winnerName }).locator('td').nth(2)).toHaveText('1');
  expect.soft(p.errors).toEqual([]);
  await closeAll([p]);
});

void SHOTS;
