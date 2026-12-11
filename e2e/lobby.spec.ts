// F01/F02 lobby look on a fresh load (BUG-001: avatars/chat unstyled before any game was opened).
import { test, expect } from '@playwright/test';
import { newPlayer, createRoom, joinRoom, shot, closeAll } from './helpers';

test('lobby: avatars and chat are styled on a fresh load; emoji + accents in chat', async ({ browser }) => {
  const h = await newPlayer(browser, 'Ada Lovelace');
  const g = await newPlayer(browser, 'Bo', { mobile: true });
  const code = await createRoom(h);
  await joinRoom(g, code);
  const box = g.page.getByRole('textbox', { name: 'Chat message' });
  await box.fill('hello there 👋 café');
  await box.press('Enter');
  await expect(h.page.getByRole('list', { name: 'Chat messages' })).toContainText('hello there 👋 café');
  // avatar is a filled circle with initials (styles from game.css are loaded in the lobby)
  const av = h.page.locator('.seat .avatar').first();
  await expect(av).toHaveText('AL');
  const st = await av.evaluate((e) => ({ r: getComputedStyle(e).borderRadius, bg: getComputedStyle(e).backgroundColor, d: getComputedStyle(e).display }));
  expect(st.r).toBe('50%');
  expect(st.d).toMatch(/grid/);
  expect(st.bg).not.toBe('rgba(0, 0, 0, 0)');
  await shot(h, 'lobby-host-1440');
  await box.scrollIntoViewIfNeeded();
  await shot(g, 'lobby-guest-chat-390');
  for (const p of [h, g]) expect.soft(p.errors).toEqual([]);
  await closeAll([h, g]);
});
