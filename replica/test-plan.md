# Test plan: Hexstead

Build: working tree (no commits), 2026-12-11. Env: local — game server `apps/server` on :8787 (real engine),
Vite dev web app on :5173. Chromium via Playwright 1.60. Desktop = 1440×900, phone = 390×844 touch (dpr 2),
phone landscape = 844×390.

How the specs work: every multiplayer case uses one browser context per player against the real server.
`e2e/helpers.ts` adds a dev-only test hook (`window.__hx()` imports the app's own `net` client and engine
helpers by URL from Vite) so a small in-page bot can fast-forward boring turns by sending the same
WebSocket actions a click would. The flow under test is always driven through the UI. Dev-card states use
the hot-seat `/sandbox` with a dev-only `window.__sandbox.debugSetState()` hook to hand out cards.
Every spec fails on console errors / page errors / 5xx, and audits every WebSocket frame a player received
for hidden-information leaks (`leaks()` in helpers).

Result legend: pass / fail (bug id) / manual.

| case | flow | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- | --- |
| F01-H1 | host settings | happy | create classic room, change mode/map/seats/points/hand limit/dice/friendly bandit/turn timer/hide bank/private | guest sees every value live; host-only controls disabled for guest ("host decides") | settings.spec F01 | pass |
| F01-H2 | | happy | start with those settings | game `settings` equal the lobby values, chip shows "Classic · 12 pts" | settings.spec F01 | pass |
| F01-E1 | | edge: change un-readies | guest ready, host changes a setting | guest un-readied, Start disabled with "Waiting for Bo" | settings.spec F01 | pass |
| F01-E2 | | edge: private room | private on (default) / off | not listed / listed on Home "Open tables" with mode, map, pts, dice, seats | settings.spec F01 | pass |
| F01-E3 | | edge: mode ↔ map | Rush → Big map disabled; Big → seats 5/6 | constraints enforced in the UI | settings.spec F01 | pass |
| F01-E4 | | edge: lobby look on a fresh load | open lobby in a new tab, phone | avatars and chat styled | zz-lobby / settings F01 screenshot | fail → fixed (BUG-001) |
| F01-E5 | | edge: emoji/accents in chat | send "hello there 👋 café" | rendered intact | lobby screenshot | pass |
| F02-H1 | join by code | happy | Home → room code → Enter → ready | lobby with "you", ready toggles | all specs | pass |
| F03-H1 | setup (snake) | happy | 2–6 players place settlement+road ×2 | round-2 resources paid; preRoll for seat 0 | all specs | pass |
| F03-E1 | | edge: touch | phone taps a corner → confirm bar → confirm | piece drops in (drop animation) | mobile.spec | pass |
| F04-H1 | classic turn | happy | roll → production → build/buy/trade → end | state advances, log lines | all classic specs | pass |
| F05-H1 | seven / discard | happy | hand limit 7, player with 8 cards on a 7 | discard dialog, must pick exactly 4 | settings.spec F05 (default 7) | pass |
| F05-E1 | | hand limit 9 | players holding 8–9 cards on a 7 | no discard; >9 discards floor(n/2) | settings.spec F05 (limit 9) | pass |
| F05-E2 | | friendly bandit on | first 7, all players < 3 pts | bandit targets exclude every tile touching an opponent | settings.spec F05 | pass |
| F05-E3 | | friendly bandit off | first 7 | bandit may go to all 18 other tiles | settings.spec F05 | pass |
| F06-H1 | player trade | happy | host offers → guest (phone) declines | offer closes for both | trade.spec | pass |
| F06-H2 | | counter | offer → guest Counter (sheet) → host Accept counter | swap done at once; original offer stays open | trade.spec | pass |
| F06-H3 | | accept + confirm | offer → guest Accept ("Waiting for Ada") → host "Trade" | swap, 2 tradeCompleted | trade.spec | pass |
| F06-H4 | | withdraw | host Withdraw | offer gone on both screens | trade.spec | pass |
| F06-H5 | bank trade | happy | Trade → Bank & harbours → give N (ratio) → take 1 | hand and bank updated | trade.spec | pass |
| F06-N1 | | negative | guest presses Trade on host's turn (classic) | disabled | trade.spec | pass |
| F07-H1 | dev cards | buy | Card button | card flies from deck, "new"/bought-this-turn, deck −1, others see count only | devcards.spec | pass |
| F07-H2 | | knight before rolling | play Ranger in preRoll → bandit → steal dialog | +1 card, back to preRoll, Roll enabled | devcards.spec | pass |
| F07-H3 | | largest army | 3rd knight | "Largest Patrol" award | devcards.spec | pass |
| F07-N1 | | one card per turn | try a 2nd card | Play disabled, "One development card per turn." | devcards.spec | pass |
| F07-H4 | | road building | play Trailblazer | 2 free roads via forced targets, no cost, back to phase | devcards.spec | pass |
| F07-H5 | | year of plenty | Good Harvest, Brick ×2 | +2 brick, bank −2 | devcards.spec | pass |
| F07-H6 | | monopoly | Corner the Market → Ore | all others' ore to me | devcards.spec | pass |
| F07-H7 | | VP card | hold a Landmark | own total +1 ("including hidden landmarks"), opponents see public pts only | devcards.spec | pass |
| F07-H8 | | VP revealed | win | game-over table shows the landmark for every viewer | devcards.spec | pass |
| F04-H2 | longest road | happy | lay 5+ chained roads | award + banner animation | devcards.spec | pass |
| F08-H1 | rush | timed dice | interval 8 s, nobody acts | rolls ~8 s apart | rush.spec | pass |
| F08-H2 | | vote | both press "Roll now" | immediate roll, "1/2" shown between | rush.spec | pass |
| F08-H3 | | rush trade | offer → decline closes; offer expires ≈10 s | no Counter button in rush; `expired` | rush.spec | pass |
| F08-H4 | | bandit alternates | sevens | robber mover rotates by seat | rush.spec | pass |
| F08-H5 | | discard lock | someone owes a discard | others see "Locked while … discards" | rush.spec (when a discard occurs) | pass |
| F08-H6 | | 4 players parallel | 4 contexts (2 phones) to 5 pts | ≥3 players built after the first roll; game over for all | rush.spec | pass |
| F08-E1 | | game-over subtitle | rush win | "N points after M rolls" | rush.spec | fail → fixed (BUG-002) |
| F09-H1 | big map | board | 5 seats, Big | 30 tiles, 11 harbours, 34 dev cards, bank 24 | extended.spec | pass |
| F09-H2 | special build | happy | two non-current players press Build break; current ends turn | builders in seat order after ender, banner "Build break · X · next: Y", Finish, then next turn | extended.spec | pass |
| F09-N1 | | negative | builder tries to trade / others press Finish | disabled | extended.spec | pass |
| F09-H3 | | 6 players | bots w/ build breaks to 5 pts | special builds happen, game over on all 6 screens | extended.spec | pass |
| F10-H1 | reconnect | lobby | guest reloads | still seated | reconnect.spec | pass |
| F10-H2 | | mid-setup | placer reloads | targets back | reconnect.spec | pass |
| F10-H3 | | mid-turn + open offer | current player reloads after rolling | same hand, still main, offer still listed; End turn works | reconnect.spec | pass |
| F10-H4 | | owing a discard | reload | discard dialog back | reconnect.spec | pass |
| F10-H5 | | second tab | open the room link in another tab | takes over | reconnect.spec | pass |
| F10-H6 | | rush | reload in rush | timer + rolls continue | reconnect.spec | pass |
| F11-H1 | win → game over | happy | points 3, quick game | dialog on all screens: winner, points table, dice histogram (sums to rolls), stats | settings.spec F11 | pass |
| F11-H2 | rematch | happy | host Rematch | everyone back in lobby with same settings, can start again; guest sees "host can start a rematch" | settings.spec F11 | pass |
| T-H1 | turn timer 15 s | setup | nobody places | server auto-places after ~15 s; idle player told "Time's up" | timer.spec | fail → fixed (BUG-003) |
| T-H2 | | idle turn | nobody rolls | server rolls + ends turn after ~15 s | timer.spec | pass |
| H-1 | hidden bank | happy | hide bank cards | "?" counts, view.bank null in every frame | settings.spec F11 | pass |
| H-2 | hidden info | audit | every frame of every spec | no opponent resources/dev types/steal types/bought card/deck order | all specs (`leaks`) | pass |
| A-1 | animations | dice | screenshot 300 ms after Roll | `.dice-tray.is-rolling`, dice tumbling | mobile.spec, devcards.spec | pass |
| A-2 | | production | after a producing roll | resource cards (`.flight`) fly to players | mobile.spec | pass |
| A-3 | | dev card | play a card | `.devshow` card reveal; buy = flight from deck | devcards.spec | pass |
| A-4 | | build | place a piece | `.drop` / `.drop--road` | mobile.spec, devcards.spec | pass |
| M-1 | phone layout | layout | 390×844 lobby + game + sheets | no horizontal overflow; action bar on screen, no overlaps, ≥40 px targets | mobile.spec | pass |
| M-2 | | target score | phone portrait | "Classic · 10 pts" chip visible | screenshots | fail → fixed (BUG-004) |
| M-3 | | landscape | 844×390 | toolbar fits | mobile.spec | pass |
| M-4 | desktop | layout | 1440×900, 5 players | toolbar fits | mobile.spec | pass |
| X-1 | a11y | screen reader labels | — | roles/labels used by every spec exist | all | partial (no axe scan, see "not verified") |
