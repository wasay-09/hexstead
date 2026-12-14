// Computer players: the host adds / changes / removes bots in the lobby, then 1 human plays with 3 bots.
import { test, expect } from '@playwright/test';
import { newPlayer, createRoom, joinRoom, runBots, view, leaks, closeAll } from './helpers';

test('bots: add, change level, remove in the lobby; 1 human + 3 bots play', async ({ browser }) => {
  const h = await newPlayer(browser, 'Ada');
  const code = await createRoom(h);
  const page = h.page;
  const seats = page.locator('.lobby__seats .seat:not(.seat--empty)');

  // A guest sees the badge and the level, but no controls.
  const g = await newPlayer(browser, 'Bo');
  await joinRoom(g, code);
  await page.getByRole('button', { name: 'Add medium bot' }).click();
  await expect(g.page.locator('.seat--bot')).toHaveCount(1);
  await expect(g.page.locator('.seat--bot .chip--bot')).toContainText('bot');
  await expect(g.page.locator('.seat--bot .seat__state--bot')).toHaveText('Medium');
  await expect(g.page.getByRole('button', { name: /Add .* bot/ })).toHaveCount(0);
  await expect(g.page.locator('.seat--bot').getByRole('radiogroup')).toHaveCount(0);
  await g.page.getByRole('button', { name: 'Leave room' }).click();
  await expect(seats).toHaveCount(2);

  // Host: fill the table with one bot per level.
  await page.getByRole('button', { name: 'Add easy bot' }).click();
  await page.getByRole('button', { name: 'Add hard bot' }).click();
  await expect(seats).toHaveCount(4);
  await expect(page.getByRole('button', { name: /Add .* bot/ })).toHaveCount(0); // table full
  const bots = page.locator('.seat--bot');
  await expect(bots).toHaveCount(3);
  // Change the medium bot to hard and back, remove the easy one and re-add it.
  const medium = bots.nth(0);
  await medium.getByRole('radio', { name: 'Hard' }).click();
  await expect(medium.getByRole('radio', { name: 'Hard' })).toHaveAttribute('aria-checked', 'true');
  await medium.getByRole('radio', { name: 'Medium' }).click();
  await expect(medium.getByRole('radio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true');
  await bots.nth(1).getByRole('button', { name: /^Remove / }).click();
  await expect(bots).toHaveCount(2);
  await page.getByRole('button', { name: 'Add easy bot' }).click();
  await expect(bots).toHaveCount(3);
  const levels = await bots.evaluateAll((els) => els.map((e) => e.querySelector('[role=radio][aria-checked=true]')?.textContent));
  expect(levels.sort()).toEqual(['Easy', 'Hard', 'Medium']);

  // Bots are always ready: the host can start right away.
  await expect(page.locator('.lobby__why')).toHaveText('Everyone is ready.');
  await page.getByRole('button', { name: /Start game/ }).click();
  await expect(page.getByRole('toolbar', { name: 'Actions' })).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.plist .pbot, .pstrip .pbot').first()).toBeVisible();
  expect(await page.locator('.plist .pbot, .pstrip .pbot').count()).toBe(3);
  // Avatars use the bot's first name only ("Juniper (bot)" → "J").
  for (const t of await page.locator('.plist .avatar, .pstrip .avatar').allTextContents()) expect(t).toMatch(/^[A-Z]{1,2}$/);
  await page.screenshot({ path: test.info().outputPath('bots-game.png') });

  // The human plays with the e2e helper; the bots play themselves on the server.
  await runBots([h], async () => {
    const v = await view(h);
    return !!v && (v.phase === 'gameOver' || v.turn >= 9);
  }, { timeout: 150_000, tick: 150 });
  const v = await view(h);
  expect(v.players.every((p: { connected: boolean }) => p.connected)).toBe(true);
  // The bots played their own turns (no timer auto-play for them).
  const evs = h.msgs.filter((m) => m.t === 'events').flatMap((m) => m.events);
  const botIds = v.players.map((p: { id: string }) => p.id).filter((id: string) => id !== v.me);
  expect(evs.filter((e: any) => e.type === 'diceRolled' && botIds.includes(e.player)).length).toBeGreaterThanOrEqual(5);
  expect(evs.filter((e: any) => e.type === 'autoAction' && botIds.includes(e.player))).toEqual([]);
  expect(leaks(h)).toEqual([]);
  expect.soft(h.errors).toEqual([]);
  await closeAll([h, g]);
});
