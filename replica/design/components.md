# Hexstead components

Live gallery: `/design` (dev only). Demo game states: `/design/game`, `/design/over`, `/design/lobby`.
Source of truth for values: `apps/web/src/styles/tokens.css`. Icons: lucide-react plus our own SVG glyphs in `src/ui/art.tsx`.
Type: Fraunces Variable (SOFT) for display and numbers, Manrope Variable for UI.

Button (`.btn`)
  variants  primary (marigold + lip), ink, danger, ghost
  sizes     sm 34px, md 42px, lg 52px, icon 40px square, block
  states    default, hover (lift 1px), active (press into lip), focus-visible (2px focus ring + 2px offset), disabled (0.45, no lip), loading (Spinner, label kept)
  tokens    bg accent / ink-btn / danger, text on-accent / on-ink, radius md, font md/700, lip shadow accent-lip
  a11y      real <button>; icon buttons carry aria-label
  used on   S01–S04

Segmented (`Segmented`)
  states    selected, hover, focus-visible, disabled option
  a11y      role=radiogroup / radio, arrow keys move selection
  used on   S02 settings, S03 trade tabs, log/chat tabs

Toggle (`Toggle`)        role=switch, aria-checked, label + description; S02
Stepper (`Stepper`)      − value +, min/max clamp, buttons disable at bounds, aria-live value; S02, S03 discard/trade
Dialog (`Dialog`)        portal, focus moves in, focus trap, Esc closes unless blocking (discard), scrim; S03, S04
Sheet (`Sheet`)          bottom sheet on phone/mid layouts, drag-free, safe-area padded; S03 trade/log/chat
Toast (`Toaster`)        polite live region, auto-dismiss 4s, error tone; all screens
Avatar (`Avatar`)        initials on player colour, connection dot, away state; S02–S04

Player row (`PlayerRow`)
  variants  full (wide left column), compact chip (phone strip, 2x2 grid in landscape)
  content   avatar + turn timer ring, name, "you" tag, cards / dev cards / patrol / road length, points, award badges
  states    current turn (outlined in player colour), away, discarding lock, bump on count change
  used on   S03

Hand (`Hand`)
  content   five resource slots (empty ones dimmed), count badges, dev cards with NEW tag and playable outline
  states    playable, not yet playable (bought this turn), selected
  a11y      each card is a button with "Grain, 2" style labels; dev card opens a Dialog with Play and a reason when disabled

Action bar (`ActionBar`)
  buttons   Road, Settle, City (build toggles), Card (buy), Trade, Build break (big map), primary Roll / End turn / rush "Roll now n/needed"
  states    armed (pressed), affordable (cost dots lit), disabled with reason in title, pending spinner
  keys      R roll, E end, 1–4 build modes, T trade, V card, Esc cancel

Board (`Board`)
  layers    static (sea contours, shore, ports, tiles, tokens; memoised), dynamic (roads, buildings, glow), bandit, targets
  targets   pulsing dots (vertices), dashed edges, dashed tile ring (bandit); role=button, tabIndex, aria-label ("Corner of Grain 6 and Ore 8")
  touch     tap arms a target, confirm bar commits; mouse clicks commit directly; drag/pinch/wheel pan-zoom with fit button
  tokens    terrain t-*, player pc-*, token face/ink/hot

Trade composer (`TradeComposer`)  Bank & harbours tab (ratios per resource), Players tab (give/want trays, recipients), counter mode
Offer card (`OfferCard`)          mine: per-player responses + Trade + Withdraw; incoming: Accept / Decline / Counter; rush hides counters and unaffordable offers
Dialogs                           Discard (blocking, meter), Steal (pick victim), Good Harvest (pick 2), Corner the Market (pick 1)
Bank panel (`BankPanel`)          five resources + dev deck, hidden when the host hides bank counts
Log / Chat (`LogChat`)            tabs, unread counter, sentences with resource glyphs
Rush HUD (`RushHud`)              countdown ring to next roll, next bandit seat, vote count
Dice (`Die`, `DiceTray`)          CSS 3D cubes, tumble + hop, sum badge (7 in danger tone)
Game over (`GameOver`)            winner crown, points table, dice histogram vs expected line, per-player stats, confetti hexes, See board / Leave / Rematch
FX overlay (`FxOverlay`)          card flights, award badge flights, dev card reveal, turn banner; all transform/opacity; reduced motion skips to the end state
