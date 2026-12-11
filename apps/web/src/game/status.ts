import type { GameView, PlayerId } from './types';
import { currentPlayerId, playerById } from './engine';

export interface Status {
  text: string;
  mine: boolean;
}

/** One short line that always tells the player what is going on. */
export function statusLine(view: GameView): Status {
  const me = view.me;
  const cur = currentPlayerId(view);
  const curName = playerById(view, cur)?.name ?? 'Someone';
  const myTurn = !!me && cur === me;
  const owed = me ? view.pendingDiscards[me] : 0;
  const discarders = Object.keys(view.pendingDiscards).length;

  if (view.phase === 'gameOver') return { text: 'Game over', mine: false };
  if (owed) return { text: `Discard ${owed} card${owed > 1 ? 's' : ''}`, mine: true };
  if (discarders) return { text: `Waiting for ${discarders} player${discarders > 1 ? 's' : ''} to discard`, mine: false };

  if (view.phase === 'setup') {
    const what = view.setup?.step === 'road' ? 'a road next to it' : 'a settlement';
    const round = view.setup?.round === 2 ? ' (second)' : '';
    return myTurn ? { text: `Place ${what}${round}`, mine: true } : { text: `${curName} is placing ${view.setup?.step === 'road' ? 'a road' : 'a settlement'}`, mine: false };
  }

  if (view.settings.mode === 'rush' && view.rush) {
    const r = view.rush.robber;
    if (r) {
      const who = playerById(view, r.player)?.name ?? 'Someone';
      if (r.player === me) return { text: r.step === 'move' ? 'Move the bandit' : 'Pick who to rob', mine: true };
      return { text: `${who} is moving the bandit`, mine: false };
    }
    if (me && (view.freeRoads[me] ?? 0) > 0) return { text: `Place ${view.freeRoads[me]} free road${view.freeRoads[me] > 1 ? 's' : ''}`, mine: true };
    return { text: 'Rush: everyone builds at once', mine: false };
  }

  switch (view.phase) {
    case 'preRoll':
      return myTurn ? { text: 'Your turn: roll the dice', mine: true } : { text: `${curName}'s turn`, mine: false };
    case 'main':
      return myTurn ? { text: 'Build, trade, or end your turn', mine: true } : { text: `${curName} is building`, mine: false };
    case 'moveRobber':
      return myTurn ? { text: 'Move the bandit to a new tile', mine: true } : { text: `${curName} is moving the bandit`, mine: false };
    case 'steal':
      return myTurn ? { text: 'Pick who to rob', mine: true } : { text: `${curName} is picking who to rob`, mine: false };
    case 'roadBuilding':
      return myTurn ? { text: `Place ${me ? view.freeRoads[me] ?? 2 : 2} free road${(me ? view.freeRoads[me] ?? 2 : 2) > 1 ? 's' : ''}`, mine: true } : { text: `${curName} is laying free roads`, mine: false };
    case 'specialBuild': {
      const sb = view.specialBuilder;
      if (sb === me) return { text: 'Your build break: build or buy, then finish', mine: true };
      return { text: `Build break: ${playerById(view, sb)?.name ?? 'someone'} is building`, mine: false };
    }
    default:
      return { text: `${curName}'s turn`, mine: myTurn };
  }
}

/** Who the timer (view.deadline) is running for right now. */
export function timedPlayers(view: GameView): PlayerId[] {
  const d = Object.keys(view.pendingDiscards);
  if (d.length) return d;
  if (view.phase === 'specialBuild' && view.specialBuilder) return [view.specialBuilder];
  if (view.settings.mode === 'rush') return view.rush?.robber ? [view.rush.robber.player] : [];
  const cur = currentPlayerId(view);
  return cur ? [cur] : [];
}
