// Per-player views and event redaction (rules.md §8).
import type { GameEvent, GameState, GameView, PlayerId, PublicPlayer, RushState } from './types';
import { totalCards } from './counts';
import { publicVictoryPoints } from './rules';
import { victoryPoints } from './engine';

/** Hide what `viewer` must not see in an event (null viewer = spectator). Never mutates the input. */
export function redactEvent(event: GameEvent, viewer: PlayerId | null): GameEvent {
  switch (event.type) {
    case 'stolen':
      return viewer !== null && (viewer === event.thief || viewer === event.victim) ? event : { ...event, resource: null };
    case 'devCardBought':
      return viewer !== null && viewer === event.player ? event : { ...event, card: null };
    default:
      return event;
  }
}

/** What `viewer` may see of the game (null = spectator). `deadline` is left null for the server to fill. */
export function playerView(state: GameState, viewer: PlayerId | null): GameView {
  const s = state;
  const over = s.phase === 'gameOver';
  const me = viewer !== null && s.players.some((p) => p.id === viewer) ? viewer : null;

  const players: PublicPlayer[] = s.players.map((p) => {
    const pub: PublicPlayer = {
      id: p.id,
      name: p.name,
      color: p.color,
      seat: p.seat,
      resourceCount: totalCards(p.resources),
      devCardCount: p.devCards.length + p.devCardsBoughtThisTurn.length,
      playedKnights: p.playedKnights,
      settlementsLeft: p.settlementsLeft,
      citiesLeft: p.citiesLeft,
      roadsLeft: p.roadsLeft,
      hasLongestRoad: p.hasLongestRoad,
      hasLargestArmy: p.hasLargestArmy,
      longestRoadLength: p.longestRoadLength,
      publicVictoryPoints: publicVictoryPoints(s, p.id),
      connected: p.connected,
    };
    if (over) {
      pub.stats = structuredClone(p.stats);
      pub.revealedDevCards = [...p.devCards, ...p.devCardsBoughtThisTurn];
      pub.revealedResources = { ...p.resources };
    }
    return pub;
  });

  const mine = me ? s.players.find((p) => p.id === me)! : null;
  let rush: RushState | null = null;
  if (s.rush) {
    rush = {
      nextRobberSeat: s.rush.nextRobberSeat,
      robber: s.rush.robber ? { ...s.rush.robber, candidates: [...s.rush.robber.candidates] } : null,
      votes: [...s.rush.votes],
      devPlayedSinceRoll: { ...s.rush.devPlayedSinceRoll },
      // Card types are private: only the viewer's own entry is kept.
      boughtSinceRoll: me && s.rush.boughtSinceRoll[me] ? { [me]: [...s.rush.boughtSinceRoll[me]] } : {},
      rolls: s.rush.rolls,
    };
  }

  return {
    id: s.id,
    settings: { ...s.settings },
    board: s.board,
    players,
    me,
    hand: mine
      ? {
          resources: { ...mine.resources },
          devCards: [...mine.devCards],
          devCardsBoughtThisTurn: [...mine.devCardsBoughtThisTurn],
          victoryPoints: victoryPoints(s, mine.id),
        }
      : null,
    bank: s.settings.hideBankCards ? null : { ...s.bank },
    devDeckCount: s.devDeck.length,
    robber: s.robber,
    buildings: structuredClone(s.buildings),
    roads: { ...s.roads },
    phase: s.phase,
    setup: s.setup ? { ...s.setup } : null,
    currentPlayer: s.currentPlayer,
    turn: s.turn,
    dice: s.dice ? [s.dice[0], s.dice[1]] : null,
    diceHistory: [...s.diceHistory],
    pendingDiscards: { ...s.pendingDiscards },
    freeRoads: { ...s.freeRoads },
    devCardPlayedThisTurn: s.devCardPlayedThisTurn,
    specialBuildQueue: [...s.specialBuildQueue],
    specialBuilder: s.specialBuilder,
    rush,
    trades: structuredClone(s.trades),
    winner: s.winner,
    deadline: null,
    log: s.log.map((e) => ({ n: e.n, event: redactEvent(e.event, me) })),
  };
}
