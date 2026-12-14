# Hexstead rules spec (authoritative)

The engine implements exactly this. Where this doc and code disagree, the doc wins
unless the doc is changed first. Sources: public rules pages and blog posts of the
reference game (see recon.md). Everything is written fresh; no code was copied.

## 0. Constants

| | base map (2–4 players) | extended map (5–6 players) |
|---|---|---|
| Tiles | brick 3, lumber 4, wool 4, grain 4, ore 3, desert 1 (19) | brick 5, lumber 6, wool 6, grain 6, ore 5, desert 2 (30) |
| Number tokens | 2,3,3,4,4,5,5,6,6,8,8,9,9,10,10,11,11,12 | 2×2, 3–6 ×3, 8–11 ×3, 12×2 (28) |
| Ports | 4× 3:1, one 2:1 per resource (9) | 5× 3:1, 2× wool 2:1, one 2:1 each other resource (11) |
| Bank | 19 per resource | 24 per resource |
| Dev deck | 14 knight, 5 VP, 2 road building, 2 year of plenty, 2 monopoly (25) | 20 knight, 5 VP, 3 RB, 3 YoP, 3 monopoly (34) |

Pieces per player: 15 roads, 5 settlements, 4 cities.
Costs: road = brick+lumber; settlement = brick+lumber+wool+grain; city = 2 grain+3 ore;
dev card = wool+grain+ore.
Scoring: settlement 1, city 2, VP card 1 (hidden), Longest Road 2, Largest Army 2.

Board generation: `generateBoard` in board.ts (random terrain; numbers with no two
6/8 adjacent and no equal numbers adjacent; shuffled port kinds on evenly spaced
coastal edges). Robber starts on the desert (first desert on extended).

Seat order: shuffled at game start with the game RNG. Colors come from the lobby.

## 1. Setup (both modes)

Snake order: seats 0..N-1 (round 1), then N-1..0 (round 2). Each placement is a
settlement, then a road touching **that** settlement.
- Settlement: empty vertex, no building on any neighbouring vertex (distance rule).
  No road connection needed in setup.
- Road: empty edge with one end at the settlement just placed.
- Round 2 settlement pays 1 of each adjacent non-desert tile's resource from the bank
  (event `setupResources`). Round 1 pays nothing.
- After the last road: classic → turn 1 for seat 0, phase `preRoll`. Rush → phase `rush`.

## 2. Classic turn

`preRoll`: current player may play one dev card (knight or any other playable card),
or `rollDice`. `main`: build, buy, trade, play one dev card (if none yet this turn),
`endTurn`. Only the current player acts, except: discards (anyone owing),
trade responses, `requestSpecialBuild` (extended map).

### 2.1 Dice
- `rollDice` → dice by the configured mode (§6). Event `diceRolled`.
- Sum ≠ 7 → production: every tile with that number, except the robber's tile, pays
  1 per settlement and 2 per city to each owner. Per resource: if the bank can't
  cover the total owed of that resource, then **if exactly one player is owed it,
  they get whatever is left; otherwise nobody gets that resource** (event
  `bankShortage`). One `resourcesProduced` event lists all payouts (per tile per
  player) and blocked tiles. → `main`.
- Sum = 7 → every player holding **more than** `discardLimit` cards must discard
  floor(hand/2) → phase `discard` (simultaneous, any order). When nobody owes →
  `moveRobber`. If nobody owed, go straight to `moveRobber`.

### 2.2 Robber
- `moveRobber {tile}`: tile ≠ current robber tile. **Friendly robber**: the tile is
  illegal if any adjacent building belongs to a player (other than the mover) whose
  *public* VP is < 3. If no tile is legal, the robber stays where it is, event
  `friendlyRobberNoTiles`, no steal, and play continues (`moveRobber` is skipped).
- Candidates = other players with a building on that tile and ≥1 resource card
  (and, with friendly robber, public VP ≥ 3). 0 → no steal (`nothingToSteal`);
  1 → steal automatically; ≥2 → phase `steal`, `steal {victim}`.
- Steal: uniformly random card from the victim's hand. Event `stolen` (resource
  visible only to thief and victim).
- Then return to `returnPhase` (`main` after a 7 roll; `preRoll` if the knight was
  played before rolling; `main` if played after).

### 2.3 Building (phase main, current player; or roadBuilding/specialBuild where noted)
- Road: empty edge, connected to own road or own building at one end; a road may
  not extend *through* a vertex occupied by an opponent's building (i.e., the
  connecting vertex must not have an opponent building, unless it connects via the
  player's own building at the other end). Pay cost, need a road piece.
- Settlement: empty vertex, distance rule, touches an own road. Need piece.
- City: own settlement → city. Settlement piece returns to supply.
- Recompute Longest Road after every road/settlement placed (§4).

### 2.4 Development cards
- Buy: pay cost, deck not empty → top card into `devCardsBoughtThisTurn` (merged
  into `devCards` at end of turn). Event `devCardBought` (card visible only to buyer).
- Play: at most **one** per turn (VP cards are never "played"). Not a card bought
  this turn. Allowed in `preRoll` or `main`.
  - Knight: `playedKnights++`, check Largest Army, → `moveRobber` (returnPhase as above).
  - Road Building: up to 2 free roads → phase `roadBuilding`; place with
    `placeRoad` (free, normal placement rules). Ends after 2 roads, or when the
    player has no road pieces / no legal edge left, or `endTurn`? No: `endTurn` is
    not allowed in `roadBuilding`; if the player can't place, it ends automatically.
    Returns to the phase it was played from.
  - Year of Plenty: take any 2 resources from the bank (must be available; if
    only one is available, may take just what exists — action carries 2, both must
    be available, otherwise error; if the bank has < 2 total cards the card can't
    be played).
  - Monopoly: every other player gives all cards of the named resource.
- VP cards count toward the holder's total immediately (hidden from others).

### 2.5 Trading (current player only initiates; phase `main`)
- Bank trade: give N of one resource for 1 of another, N = 2 (own 2:1 port of
  that resource), 3 (own 3:1 port), else 4. May batch several at once (give
  multiple multiples, get several); can't get a resource you give; bank must have it.
- Player trade: current player `offerTrade {give, get, to?}` — give/get non-empty,
  disjoint resource types (can't trade a resource for itself), proposer must hold
  `give`. Other players respond accept/decline; an acceptor must hold `get` at
  confirm time. Proposer `confirmTrade {offerId, withPlayer}` with an acceptor →
  swap. Any player in `to` may `offerTrade {..., counterTo}` = counter-offer sent
  to the current player only (classic only). Offers are cleared at end of turn and
  when cancelled. A completed trade closes that offer (other offers stay open).
  When an offer closes (cancelled, completed, all declined), counter-offers to it close too.
  No gifts: both sides non-empty.
- Trades only in `main` (not preRoll, not during robber/discard).

### 2.6 End turn & winning
- `endTurn` (phase main): cancel offers, merge bought dev cards, next seat → turn+1,
  `preRoll`. Extended map with a non-empty special build queue → `specialBuild`
  first (§5).
- Win: a player wins when, **on their own turn**, their total VP (incl. hidden VP
  cards) ≥ `victoryPoints`. Check after every action of the current player and at
  the start of their turn. → `gameOver`, event `gameOver` with final points; reveal
  all dev cards and stats in views.

## 3. Rush mode (base map, 2–4 players)

Same setup (§1). After setup, phase `rush`: **no turns**.
- Dice roll on a server timer every `rushDiceInterval` seconds (system action
  `rushRoll`). `voteRoll`: when every connected player has voted, the server rolls
  immediately. Votes reset each roll. The timer does not run while a discard or a
  robber move is pending.
- Production as classic. A 7: discards as classic with `discardLimit` (rush default 9).
  While anyone owes a discard, **everyone else is locked** (only `discard` allowed).
  Then the robber goes to `rush.nextRobberSeat` (then that index rotates +1): they
  get `rush.robber = {step:'move'}`. Others may keep acting while the robber moves.
- Everyone may at any time (not during setup, not during a discard): build, buy dev
  cards, bank trade, offer/respond/confirm trades, play dev cards.
- Building conflict: first action processed wins (the engine is serialised).
- Dev cards: each player may play one dev card per dice roll
  (`rush.devPlayedSinceRoll`); cards bought since the last roll can't be played
  until after the next roll. Knight → that player gets `rush.robber`; illegal if a
  robber move is already pending. Road Building → `freeRoads[player] = 2`, they
  place roads with `placeRoad` while > 0 (free), others keep playing.
- Trades: any player may offer to any others; no counter-offers; declining removes
  you; when every recipient has declined, the offer closes. Offers expire after a
  timeout (server system action `expireTrade`, 10 s).
- Win: immediately when any player's total VP ≥ target (check every player after
  every action; ties impossible as actions are serialised: the acting player first).
- Friendly robber on by default; same rule.

## 4. Longest Road & Largest Army

- Longest road length = longest simple path (no edge reused, vertices may repeat)
  through a player's roads, where the path may not pass *through* a vertex holding
  an opponent's building (it may end there).
- Holder needs ≥ 5. Someone takes it only by having strictly more than the holder.
  If the holder's length drops (road broken by an opponent settlement): recompute;
  if the holder is still ≥ every other player and ≥ 5, they keep it; otherwise the
  unique longest player with ≥ 5 gets it; if tied among others or none ≥ 5, nobody
  holds it. Event `longestRoad` on every change.
- Largest Army: ≥ 3 played knights and strictly more than the current holder.

## 5. Special Build Phase (extended map only)

- Any non-current player may `requestSpecialBuild` during another player's turn
  (preRoll/main/discard/robber/roadBuilding phases). No duplicates. Builders go in seat order starting after the player whose turn just ended.
- On `endTurn` with requests: phase `specialBuild`, `specialBuilder` = first in queue
  in seat order starting after the player who just ended. Each builder may build
  roads/settlements/cities and buy dev cards — **no trades, no dev card plays, no
  winning** (VP win is checked on their own next turn). `endTurn` ends their phase;
  next requester; then the next player's normal turn starts.

## 6. Dice

Random: two independent uniform d6 from the game RNG.

Balanced (own implementation of the publicly described design):
1. A deck of the 36 ordered pairs (d1,d2). Before each draw, if fewer than 13
   cards remain, refill to the full 36.
2. For each sum s (2..12): base(s) = remainingPairs(s) / remainingCards.
3. Recent penalty: keep the last 5 sums. w(s) = base(s) × max(0, 1 − 0.34 × count of
   s in the last 5).
4. Seven balancing when ≥ 2 players: w(7) ×= clamp(imbalance + streak, 0, 2), where
   for roller R:
   - ideal = 1 / (number of distinct players who have rolled so far, incl. R);
   - if totalSevens < number of players in the game: imbalance = 1; else
     actual = sevens(R) / totalSevens, imbalance = 1 + (ideal − actual) / ideal;
   - streak: if a 7-streak exists (same roller rolled the latest consecutive 7s,
     other sums don't break it): streak = −0.4 × count when R owns it, +0.4 × count
     otherwise; no streak → 0.
5. If every weight is 0, use the base weights. Pick a sum by weighted random, then
   a uniformly random remaining pair with that sum; remove it from the deck.
6. After a 7 by R: sevens(R)++, totalSevens++, streak = same roller ? count+1 : {R,1}.
In rush the "roller" for balancing is the player who will move the robber
(`nextRobberSeat`).

## 7. Timers (server)

Classic `turnTimer` T (0 = none):
- Setup placement: T per placement (settlement+road together).
- preRoll/main: T for the turn; auto = roll if needed, then end turn.
- Discard: max(15 s, T/2) for everyone owing.
- Robber move/steal: max(15 s, T/2).
- Road building: same as robber.
- Special build: max(15 s, T/2) each; auto = end.
Rush: setup placements 15 s each; discard 15 s; robber 15 s; dice every `rushDiceInterval`.
`autoAction(state, player)` returns the legal default; the server applies it with an
`autoAction` event. Defaults (deterministic per state, never spend cards):
- setup settlement: random among the top 3 legal vertices by pip sum (2/12 = 1 … 6/8 = 5,
  ties by resource diversity); setup road: toward the best open spot reachable from it;
- discard: always from the largest pile;
- robber: the tile hurting opponents most (pips × their buildings, a city counts double),
  never one touching the mover's own buildings when avoidable (friendly robber respected);
- steal: the victim with the most cards; road building: toward the best open spot.

Offline players: when everyone the game waits on is a disconnected human, the server
auto-acts after `offlineGraceMs` (5 s) — also with T = 0 — capped by the normal timer;
reconnecting during the grace restores the normal remaining time. While no human player
is connected at all, every timer (turn, sub, Rush dice, trade expiry) and the bots pause
and later resume with their remaining time; a room with no connected member is closed
after 5 minutes.

Bots (server): computer seats decide with `botAction(view, level, rng)` from their own
redacted view, after a short think delay, through the normal action path. A rejected or
missing decision falls back to `autoAction` / end turn; a bot's unanswered trade offer is
withdrawn after a few seconds.

## 8. Hidden information (playerView / redactEvent)

Discards are public (like the physical game; bank counts reveal them anyway).
Others never see: a player's resource types (only counts), dev card types (only
count), dev deck order, RNG (ChaCha20, 256-bit server seed — not predictable from public rolls), balanced dice deck/internals, steal resource
(except thief & victim), bought card (except buyer). With `hideBankCards`, bank
counts are hidden. At `gameOver` everything about players is revealed.

## 9. Engine clarifications

Interpretations the engine implements where the text above is silent, ambiguous or
self-contradictory. Each line is a "Clarification:".

- Clarification (§2.4 Road Building): the card can't be played with 0 road pieces or no
  legal edge (error, card kept). Otherwise it ends automatically after 2 roads, or as soon
  as the player has no piece / no legal edge left (e.g. 1 piece left → 1 road).
- Clarification (§2.4 Year of Plenty): the action names 2 resources and both must be in
  the bank (same resource twice needs 2); with < 2 bank cards the card isn't playable.
- Clarification (§2.4 Knight with no legal robber tile): the card is consumed, counts for
  Largest Army, the robber stays (event `friendlyRobberNoTiles`).
- Clarification (§2.5): an acceptor must hold `get` when accepting and again at confirm.
  Accepting a counter-offer (current player) completes it immediately — its proposer
  already agreed. The original offer stays open. In both modes an offer closes when
  every recipient has declined; in classic a responder may change their answer, in Rush
  a decline is final. At most 5 open offers per proposer. `tradeCancelled.reason` says
  why an offer closed (cancelled / expired / declined / turnEnded).
- Clarification (§2.1 bank shortage): when a single owed player gets a partial payout the
  resource is still reported (`bankShortage` event and `shortages`).
- Clarification (§8): `discarded` resource types are visible only to the discarder.
- Clarification (§4): the `longestRoad` event fires only when the holder changes.
- Clarification (§2.6): in classic the current player's VP is checked after every action
  during their turn (whoever acted) and when their turn starts; never during
  `specialBuild`. In Rush the acting player is checked first, then seat order.
- Clarification (§5): requests are also accepted during `roadBuilding`. Builders go in seat
  order after the player who ended (the queue is sorted at `endTurn`). `currentPlayer`
  stays the ender during the phase. Dev cards bought in a special build become playable
  from the builder's next turn.
- Clarification (§3 Rush): `turn` is 1 for the whole Rush phase (use `rush.rolls`).
  `nextRobberSeat` starts at seat 0. `diceRolled.player` is the balancing roller (the
  player who would move the robber on a 7). After a 7 with discards owed, `rush.robber`
  already names the mover (step `move`) but the move is only possible once discards are
  done; `robberTurn` fires then. The robber mover is locked out of every other action
  until the move (and steal) is done; everyone else may act. `voteRoll` is not allowed
  while a discard or robber move is pending; the final vote (or a disconnect that leaves
  only voters connected) rolls immediately inside the engine. If a Rush steal victim has
  no cards left when the steal resolves, nothing is stolen (`nothingToSteal`). Road
  Building adds 2 free roads (capped by pieces); unplaceable free roads are dropped.
  `rush.boughtSinceRoll` is mirrored for the buyer only in views.
- Clarification (stats): `tradesMade` counts completed player trades (both sides), not bank
  trades. `resourcesGained` counts production and setup payouts only.
- Clarification (settings): changing mode without a discard limit applies the new mode's
  default (7 / 9); changing map without a player count applies 4 (base) / 6 (extended);
  a positive turn timer never snaps to 0 ("off").
- Clarification (board): if rejection sampling of number tokens fails (≈0.7% of extended
  boards), a randomised backtracking placement on a fresh terrain shuffle is used.
