# Recon map (replica-recon)

Scope: an online game in the hex-tile resource-trading genre, studied from an
existing web implementation of the genre (the "reference"). Slice: base game only — Classic (base map 2–4 and
extended map 5–6 players) and Rush, private rooms with host settings. Clean room:
only the reference's public rules pages and blog posts were used. No reference code,
assets, copy, name or look. Our product has its own name (working title Hexstead),
palette, art and wording.

## Sources (public)
| source | gives |
|---|---|
| reference's public rules pages (base, 5–6 players) | base rules, dev card rules, setup, extended counts, special build phase |
| reference's public blog posts on balanced dice (2020, 2024) | balanced dice design (re-implemented from the prose description) |
| reference's public FAQ / rules / dev posts on its real-time mode | rush mode |
| reference's public rules clarification post | bank shortage, trade edge cases |

## Screens
| ID | screen | purpose |
|---|---|---|
| S01 | Home | name, create room, join by code, public rooms |
| S02 | Room lobby | seats, colors, ready, host settings, invite link, chat, start |
| S03 | Game | board, hand, actions, trade panel, players, log/chat, dice, timers |
| S04 | Game over | winner, points breakdown, dice histogram, stats, rematch |

## Flows
- F01 Host creates room → sets options → shares link → friends join → start
- F02 Join via link/code → pick color → ready
- F03 Setup placements (snake)
- F04 Classic turn: roll → produce → build/trade/dev → end
- F05 Seven: discard → robber → steal
- F06 Player trade: offer → responses → confirm / counter / cancel
- F07 Dev card plays (each type)
- F08 Rush: timed rolls, parallel play, votes, alternating robber
- F09 Special build (5–6)
- F10 Reconnect mid-game
- F11 Win → game over → rematch

Feature matrix: features.csv. Rules: rules.md.
Hardest parts: rules correctness (longest road, rush concurrency), hidden-info
redaction, smooth animations on mobile.
