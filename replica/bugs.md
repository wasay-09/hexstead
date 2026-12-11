# Bugs: Hexstead

QA pass 2026-12-11. Build: working tree (no git commits, so "fixed in" names the files changed).
Browser: Chromium (Playwright 1.60), desktop 1440×900 and phone 390×844 touch. Server: apps/server on :8787
(restarted after the engine's ChaCha20 / public-discard change), web: Vite dev on :5173.
Screenshots: `replica/clone-screens/qa/`.

Summary: 0 × S1, 1 × S2, 4 × S3, 4 × S4. Fixed: S2 ×1, S3 ×4. Open: S4 ×4 (cosmetic) and one
server-side follow-up. No engine (packages/engine) bugs reproduced.

---

### BUG-001: Lobby avatars and lobby chat are unstyled on a fresh load

- Severity: S3
- Flow / case: F01 / F01-E4, F02
- Screen: S02 lobby
- Browser / device: Chromium, 390 and 1440

Steps
1. Open the app in a new tab, create a room (or join one by code).
2. Look at the player list and the chat card.

Expected: round coloured avatars with initials, green online dot on the avatar; styled chat list and input.
Actual: no avatar circle — only a stray dot and a tiny letter; chat list/input unstyled. Only looked right in a tab
that had already shown a game (e.g. after a rematch), because `.avatar`, `.who--*`, `.chat*`, `.log__empty` live in
`game.css`, which is only imported by the lazily loaded `GameScreen`.
Evidence: `replica/clone-screens/qa/lobby-guest-settings-390.png` (before), `lobby-host-1440.png`, `lobby-guest-chat-390.png` (after); `e2e/lobby.spec.ts` checks the computed avatar style.
Status: fixed — `apps/web/src/screens/Room.tsx` now imports `../styles/game.css`.

### BUG-002: Rush game-over says "6 points after 1 turns"

- Severity: S3
- Flow / case: F08 / F08-E1, F11
- Screen: S04 game over

Steps
1. Play a Rush game to a win (e.g. `e2e/rush.spec.ts`).

Expected: "6 points after 64 rolls" (Rush has no turns).
Actual: "6 points after 1 turns" — `turn` stays 1 for the whole Rush phase (rules §9), and the subtitle used
`view.turn > 0 ? turns : rolls`. Also "1 turns" in classic.
Evidence: `replica/clone-screens/qa/rush4-gameover-390.png` (before); rush.spec asserts `/points after \d+ rolls/`.
Status: fixed — `apps/web/src/game-ui/GameOver.tsx` uses rolls in Rush and pluralises.

### BUG-003: Turn-timer auto-moves are invisible to the player they happen to

- Severity: S3
- Flow / case: §7 timers / T-H1
- Screen: S03

Steps
1. Room with Turn timer 15s, start, don't place anything.
2. After ~15 s the server places a settlement + road for you.

Expected: the player is told the clock ran out (log.tsx even has a "Time ran out: … automatically." line).
Actual: nothing — the pieces just appear. The server sends `autoAction` only in the `events` feed; the log renders
`view.log`, which never contains it, and the animation director ignored it.
Evidence: `e2e/timer.spec.ts`; after fix `replica/clone-screens/qa/timer-timesup-390.png`.
Status: fixed for the affected player — `apps/web/src/anim/director.ts` shows a "Time's up · The game moved for you"
banner (once per timeout). Open follow-up (S4, server): the log line in `log.tsx` (`case 'autoAction'`) is still
dead code; other players can't see that a move was automatic. Needs the server to put the event somewhere the
view carries (or the client to keep a side log) — not changed here.

### BUG-004: On phones the target score is shown nowhere

- Severity: S3
- Flow / case: F01-H2 / M-2
- Screen: S03, phone portrait

Steps
1. Join a game on a 390×844 phone with "Points to win" 3 (or anything).

Expected: the "Classic · 3 pts" chip, as on desktop.
Actual: `.game--phone .game__mode { display: none }` hid it; nothing else on the phone shows the target.
Evidence: `replica/clone-screens/qa/hidden-bank-390.png` (before), `extended-specialbuild-watcher-390.png` (after).
Status: fixed — `apps/web/src/styles/game.css` only hides it in the short landscape bar.

### BUG-005: Web app no longer compiled after the engine RNG change

- Severity: S2 (build broken: `pnpm --filter @hexstead/web build` failed)
- Flow / case: all

Steps
1. After the engine moved to ChaCha20 (`RngState = number[]`), run `pnpm --filter @hexstead/web build`.

Expected: builds.
Actual: `TS2322: Type 'number' is not assignable to type 'RngState'` in `src/screens/Home.tsx` (home island art)
and `src/dev/mock.ts` (`generateBoard({ rng: { rng: seed } })`). Vite dev still ran, so only the build caught it.
Status: fixed — both now pass `seedFrom(seed)`; `seedFrom` re-exported from `apps/web/src/game/engine.ts`. Build green.

### BUG-006: Event banners draw over the game-over title

- Severity: S4
- Flow / case: F11
- Steps: win with the action that also takes Longest Road (seen in a 4-player Rush run).
- Expected: game-over card unobstructed. Actual: "Cy takes the Longest Road" banner sits on top of "Cy wins" for ~1.7 s.
- Evidence: `replica/clone-screens/qa/rush4-gameover-390.png`.
- Status: open (suggest `fx.reset()` / suppress banners when `showOver` becomes true).

### BUG-007: Phone: "Your turn" banner covers the player strip

- Severity: S4
- Steps: phone portrait, your turn starts.
- Actual: the banner sits over the opponents' chips (card counts/points) for ~1.3 s.
- Evidence: `replica/clone-screens/qa/phone-5p-strip-390.png`, `timer-timesup-390.png`.
- Status: open (move phone banners below the strip, e.g. top of the board area).

### BUG-008: A seven is given away before the dice land

- Severity: S4
- Steps: roll a 7; look ~300 ms after pressing Roll.
- Expected: bandit targets / "Move the bandit" once the dice show 7.
- Actual: status pill and dashed bandit targets come from the live view and appear while the dice are still tumbling.
- Evidence: `replica/clone-screens/qa/anim-roll-300ms-390.png`.
- Status: open (drive `forced` targets / status from `shown`, or gate them on the dice animation).

### BUG-009: Phone Rush HUD hides who moves the bandit next

- Severity: S4
- Steps: Rush on a phone; compare with desktop.
- Actual: desktop shows "7 → (avatar) you"; phone hides it (`.game--phone .rushhud__robber { display: none }`), so phone players never learn the rotation.
- Evidence: `rush-hud-390.png` vs `rush-hud-1440.png`.
- Status: open.

### (test, not product) Server e2e test asserted private discards

`apps/server/test/e2e.test.ts` expected `discarded.resources` to be null for other viewers; discards are public
since the engine change. Updated the assertion to the new contract; server suite 53/53 green.

---

## To check (not reproduced as bugs)

- Animations fast-forward by design when a newer action arrives while one is playing (e.g. rolling within ~1 s of a
  steal skips the dice tumble). Intended per `director.ts`, but feels abrupt on fast players.
- Phone game-over card: second player's stats need a scroll inside the card; footer stays reachable. OK, noting.
- Statistical effect of Balanced vs Random dice: only the setting reaching the game is verified.
- Friendly bandit with players ≥ 3 points (only the < 3 case is tested).
- Bank shortage, Year of Plenty with < 2 bank cards, Road Building with 1 piece left: engine-level, not driven from UI.
- Accessibility: no axe scan was run (`@axe-core/playwright` not installed); roles/labels were good enough for every
  selector in the specs. Discard stepper focus ring is clipped on the left (`reconnect-discard-1440.png`).
