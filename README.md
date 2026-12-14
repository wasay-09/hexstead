<div align="center">

<img src="apps/web/public/icons/icon.svg" width="88" alt="Hexstead logo" />

# Hexstead

**Claim hex land, trade timber for grain, and race your friends to ten points.**
A real-time multiplayer board game for the browser, as smooth on a phone as it is on a desktop.

![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![Node](https://img.shields.io/badge/Node-WebSocket_server-417e38?logo=nodedotjs&logoColor=white)
![Tests](https://img.shields.io/badge/tests-264_passing-2ea44f)
![PWA](https://img.shields.io/badge/PWA-installable-5a0fc8)
![License: MIT](https://img.shields.io/badge/license-MIT-yellow)

### [▶ Play now: hexstead-9m6z.onrender.com](https://hexstead-9m6z.onrender.com)
<sub>Free hosting: if nobody has played for a while, the first load takes about a minute while the server wakes up.</sub>

<img src="docs/media/game-desktop.jpg" alt="A game in progress on desktop" width="100%" />

</div>

---

## See it move

<div align="center">
<img src="docs/media/gameplay.gif" alt="Dice tumble, tiles light up, and resource cards fly to each player" width="90%" />
<br/><sub>Dice tumble and land, the producing tiles light up, and resource cards fly to each player. The engine is playing four seats here.</sub>
</div>

## Features

### Two ways to play
| | |
|---|---|
| **Classic** | Turn-based. Roll, collect, trade, build, and buy development cards. Standard island for **2–4 players**, or the 30-tile big island for **5–6 players**, with *build breaks* between turns so nobody waits too long. |
| **Rush** | No turns. Dice roll on a timer (5–20 s), everyone builds and trades at once, and players can vote to roll early. The bandit passes around the table on each seven, and each player can play one dev card per roll. A game takes about ten minutes. |

### Your room, your rules
Create a room, share the link, fill empty seats with **bots (Easy, Medium or Hard)**, and set the table:
**mode · map · seats · points to win (3–20) · hand limit on a seven (5–20) · random or balanced dice · friendly bandit · turn timer or Rush dice interval · hide bank cards · private or public room.**

### The full base game
- Setup in snake order, with resources from your second homestead
- Production, the bank running dry, and discarding on a seven
- Bandit placement and stealing, including the *friendly bandit* rule (players under 3 points are safe)
- Roads, homesteads and cities, with correct placement rules everywhere
- All five development cards: Ranger, Trailblazer, Good Harvest, Corner the Market, Landmark
- Longest road (including roads broken by an opponent) and largest patrol
- Bank and harbour trades (4:1, 3:1, 2:1). Player trades in a few taps: tap cards in your hand to offer, see live who accepted, declined or is still thinking, and trade with any acceptor. Counter-offers in Classic, a 10-second expiry bar in Rush
- Turn timers that play for you when time runs out, placing your homesteads on the best-odds spots
- If a player drops, their turn is played for them after 5 seconds instead of waiting out the timer; if everyone leaves, the game pauses, and the room closes after 5 minutes
- Reconnect after a refresh or a lost connection without losing your seat
- Chat, a game log, and a game-over screen with a points breakdown, per-player stats and a dice histogram compared against the expected odds

### Bots
Add computer players from the lobby. They only see what a human in their seat could see.
- **Easy**: grabs good spots, builds whatever it can afford, never trades with you.
- **Medium**: plans its next build, trades with the bank and harbours, plays Rangers, and accepts fair trades.
- **Hard**: also weighs scarce resources, plans roads toward the best spots and longest road, targets the leader with the bandit, and asks the table for trades.

### Fair dice
- **Random**: two independent dice.
- **Balanced**: draws from a 36-card deck of every dice combination. The deck reshuffles when 12 cards remain. A sum that just came up is less likely to repeat, and sevens are spread fairly between players, so streaks are rarer but the odds still hold.
- **Unpredictable**: dice are drawn from ChaCha20 with a 256-bit secret seed per game. The server holds the real game state and only ever sends each player what they're allowed to see.

### Feels like an app
- SVG board with drag, pinch and scroll zoom, and large touch targets. On touch screens you tap to select a spot, then confirm, so you don't misplace pieces
- Layouts for phone portrait, phone landscape and desktop, with light and dark themes
- Animations for dice, resource cards, dev card reveals, pieces dropping in, the bandit's arc and award badges. Reduced-motion settings are respected
- Sound for dice, harvests, building, dev cards, the bandit, trades, your turn and the timer's last seconds, all synthesized in the browser (no audio files). Mute and volume in the game header
- Installable PWA. The game screen loads as a separate chunk (about 20 KB gzipped)

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/media/home.jpg" alt="Home screen"/><br/><sub><b>Home</b>: start a Classic or Rush game, join by code, or browse open tables</sub></td>
<td width="50%"><img src="docs/media/lobby-settings.jpg" alt="Room lobby with host settings"/><br/><sub><b>Room</b>: invite link, seats, bots and colours, and the host's table rules</sub></td>
</tr>
<tr>
<td><img src="docs/media/six-players.jpg" alt="Six players on the big island"/><br/><sub><b>5–6 players</b>: the big island, during a build break</sub></td>
<td><img src="docs/media/rush.jpg" alt="Rush mode"/><br/><sub><b>Rush</b>: countdown to the next roll, vote to roll now, and who moves the bandit next</sub></td>
</tr>
<tr>
<td><img src="docs/media/dev-knight.jpg" alt="Playing a Ranger card"/><br/><sub><b>Dev cards</b>: a Ranger flips to the centre, then you move the bandit</sub></td>
<td><img src="docs/media/dev-monopoly.jpg" alt="Playing Corner the Market"/><br/><sub><b>Corner the Market</b>: everyone's cards of one resource fly to you</sub></td>
</tr>
<tr>
<td><img src="docs/media/trade.jpg" alt="Trade composer"/><br/><sub><b>Trading</b>: see who accepted, then trade with any of them</sub></td>
<td><img src="docs/media/game-over.jpg" alt="Game over screen"/><br/><sub><b>Game over</b>: points, stats, and the dice histogram against the expected curve</sub></td>
</tr>
</table>

<p align="center">
<img src="docs/media/phone-game.jpg" width="31%" alt="Phone: game"/>&nbsp;
<img src="docs/media/phone-trade.jpg" width="31%" alt="Phone: incoming trade offer"/>&nbsp;
<img src="docs/media/phone-rush.jpg" width="31%" alt="Phone: Rush mode"/>
<br/><sub>On a phone: the board, an incoming trade offer, and Rush mode</sub>
</p>

## Quick start

Requires **Node 22+** and **pnpm 10**.

```bash
pnpm install
pnpm dev     # game server on :8787 and web app on :5173 (proxies /ws)
```

Open <http://localhost:5173>, create a room, and send the invite link to a friend. On the same Wi-Fi, a phone can join at `http://<your-computer-ip>:5173`.

Dev-only routes:
- `/sandbox?players=4&mode=classic|rush&map=base|extended`: hot-seat play against the real engine, with no server needed.
- `/design`: the component gallery.

### Deploy (free)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/wasay-09/hexstead)

`render.yaml` sets up one free Render web service that serves both the app and the game socket. On the free plan the service stays awake while a game is being played, sleeps after 15 idle minutes, and takes about a minute to wake on the next visit. While it's asleep it uses none of the 750 free hours a month. Rooms are kept in memory, so they don't survive a restart.

### Production

```bash
pnpm --filter @hexstead/web build                 # → apps/web/dist
PORT=8787 pnpm --filter @hexstead/server start    # serves the app and /ws on one port
```

## How it's built

```
┌───────────────────────┐   WebSocket (JSON)   ┌───────────────────────┐
│  apps/web             │ ◀──────────────────▶ │  apps/server          │
│  React · SVG board    │   events → animate   │  rooms · sessions     │
│  animation director   │   snapshot → truth   │  timers · auto-moves  │
└──────────┬────────────┘                      └──────────┬────────────┘
           │        both import the same pure rules       │
           └─────────────────▶  packages/engine  ◀────────┘
                  board · rules · dice · per-player views
```

| path | what |
|---|---|
| `packages/engine` | Pure TypeScript rules with no dependencies. `applyAction(state, player, action)` returns a new state plus events. Also board generation, balanced dice, and per-player views with hidden information removed. |
| `apps/server` | Node WebSocket server. Rooms with shareable codes, session tokens for reconnecting, one action processed at a time per room, timers and auto-moves, Rush dice clock, chat, rate limits. |
| `apps/web` | React 19 and Vite client. Each action's events play through an animation queue; the server snapshot that follows is always the source of truth. |
| `e2e/` | Playwright specs that drive several real browsers (desktop and phone) through every flow. |
| `replica/` | Design and QA docs: rules spec, feature matrix, test plan, bug log, design tokens. |

## Tests

```bash
pnpm --filter @hexstead/engine test     # 166 rule tests + bot simulations + fuzzing (FUZZ_GAMES=2000 plays 14,000 full games)
pnpm --filter @hexstead/server test     # 76 tests: rooms, bots, timers, offline play, reconnect, hidden info, full games over real sockets
npx playwright test                     # 22 multi-browser end-to-end flows
LIVE_URL=https://… npx playwright test -c playwright.live.config.ts   # smoke-test a deployed site
```

The fuzzer plays thousands of complete games in every mode and player count. After every single action it checks that cards and pieces are conserved, that every placement was legal, that victory points add up, and that no view leaks hidden information.

## Roadmap

- [ ] Accounts, ranked play, friends
- [ ] iOS and Android apps (Capacitor shell around the same web app)
- [ ] More maps and expansions
- [ ] Saving rooms so they survive a server restart

## License

[MIT](LICENSE). The bundled `.claude/skills/replica-*` are third-party skills, also MIT (see `.claude/skills/REPLICA-LICENSE`).
