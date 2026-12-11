// Regenerates README media: a gameplay GIF (from the dev sandbox) and the home
// screenshots (from the production build). Other README screenshots come from
// the Playwright specs (replica/clone-screens/qa), exported to docs/media as JPEG. Usage:
//   pnpm dev                          # dev servers (sandbox route)
//   PORT=8790 pnpm --filter @hexstead/server start   # after `pnpm --filter @hexstead/web build`
//   node scripts/readme-media.mjs
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';

const OUT = 'docs/media';
const TMP = 'docs/media/.video';
mkdirSync(OUT, { recursive: true });
rmSync(TMP, { recursive: true, force: true });

const browser = await chromium.launch();

// 1) Home, production build, dark and light
for (const scheme of ['dark', 'light']) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: scheme });
  const page = await ctx.newPage();
  await page.goto('http://localhost:8790/');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/home${scheme === 'dark' ? '' : '-light'}.jpg`, type: 'jpeg', quality: 86 });
  await ctx.close();
}

// 2) Gameplay GIF from the sandbox
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: TMP, size: { width: 1280, height: 800 } } });
const page = await ctx.newPage();
const t0 = Date.now();
await page.goto('http://localhost:5173/sandbox?players=4&mode=classic&map=base');
await page.waitForFunction(() => !!window.__sandbox);
const step = () => page.evaluate(() => window.__sandbox.autoStep());
const phase = () => page.evaluate(() => window.__sandbox.state.phase);
// setup quickly
for (let i = 0; i < 60 && (await phase()) === 'setup'; i++) { await step(); await page.waitForTimeout(60); }
await page.waitForTimeout(1500);
const start = (Date.now() - t0) / 1000;
// a few real turns at watchable speed: roll → animations → resolve → end
for (let turn = 0; turn < 5; turn++) {
  await step(); // roll
  await page.waitForTimeout(2600);
  for (let k = 0; k < 8 && (await phase()) !== 'main' && (await phase()) !== 'preRoll'; k++) { await step(); await page.waitForTimeout(900); }
  await step(); // end turn
  await page.waitForTimeout(900);
}
const end = (Date.now() - t0) / 1000;
await ctx.close();
await browser.close();

const video = `${TMP}/${readdirSync(TMP).find((f) => f.endsWith('.webm'))}`;
const filters = 'fps=15,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160[p];[b][p]paletteuse=dither=bayer:bayer_scale=4';
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(start), '-to', String(end), '-i', video, '-vf', filters, `${OUT}/gameplay.gif`]);
rmSync(TMP, { recursive: true, force: true });
console.log('done', { start, end });
