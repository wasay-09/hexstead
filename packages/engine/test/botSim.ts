// Bots-only game simulator: botAction + applyAction, with the server's jobs
// (Rush dice timer, cancelling unanswered bot offers) done inline.
import {
  applyAction,
  applySystem,
  autoAction,
  botAction,
  pendingActors,
  playerView,
  victoryPoints,
  type Action,
  type BotLevel,
  type GameSettings,
  type GameState,
  type PlayerId,
} from '../src/index';
import { randInt, seedFrom, type Rng } from '../src/rng';
import { newGame } from './helpers';

export interface SimResult {
  winner: PlayerId | null;
  winnerLevel: BotLevel | null;
  actions: number;
  turns: number;
  rolls: number;
  rejected: { player: PlayerId; action: Action; error: string; phase: string }[];
  stalled: string | null;
  levels: Record<PlayerId, BotLevel>;
  points: Record<PlayerId, number>;
}

export function simulate(opts: {
  n: number;
  levels: BotLevel[];
  seed: number | string;
  settings?: Partial<GameSettings>;
  maxActions?: number;
  /** Rush: a dice roll every this many bot actions (the server's dice timer). */
  rollEvery?: number;
}): SimResult {
  const { n, seed } = opts;
  let s: GameState = newGame(n, opts.settings ?? {}, seed);
  const levels: Record<PlayerId, BotLevel> = {};
  const rngs: Record<PlayerId, Rng> = {};
  for (let i = 0; i < n; i++) {
    levels[`p${i}`] = opts.levels[i % opts.levels.length];
    rngs[`p${i}`] = { rng: seedFrom(`bot:${seed}:${i}`) };
  }
  const sim: Rng = { rng: seedFrom(`sim:${seed}`) };
  const max = opts.maxActions ?? 30000;
  const rollEvery = opts.rollEvery ?? 16;
  const rejected: SimResult['rejected'] = [];
  let actions = 0;
  let sinceRoll = 0;
  let stalled: string | null = null;
  const rush = s.settings.mode === 'rush';
  const blocked = (g: GameState) => Object.keys(g.pendingDiscards).length > 0 || !!g.rush?.robber;

  const apply = (p: PlayerId, a: Action): boolean => {
    const r = applyAction(s, p, a);
    if (!r.ok) {
      rejected.push({ player: p, action: a, error: r.error ?? '?', phase: s.phase });
      return false;
    }
    s = r.state;
    return true;
  };

  while (s.phase !== 'gameOver' && actions < max) {
    if (rush && s.phase === 'rush' && !blocked(s) && sinceRoll >= rollEvery) {
      const r = applySystem(s, { type: 'rushRoll' });
      if (r.ok) s = r.state;
      sinceRoll = 0;
      continue;
    }
    const acts: [PlayerId, Action][] = [];
    for (const p of s.players) {
      const a = botAction(playerView(s, p.id), levels[p.id], rngs[p.id]);
      if (a) acts.push([p.id, a]);
    }
    if (!acts.length) {
      // Server: cancel unanswered bot offers, roll the Rush dice.
      const o = s.trades[0];
      if (o) {
        if (!apply(o.from, { type: 'cancelTrade', offerId: o.id })) break;
        continue;
      }
      if (rush && s.phase === 'rush' && !blocked(s)) {
        sinceRoll = rollEvery;
        continue;
      }
      // Fall back to the timeout default for whoever the game waits on.
      const who = pendingActors(s)[0];
      const auto = who ? autoAction(s, who) : null;
      if (!who || !auto || !apply(who, auto)) {
        stalled = `nothing to do in ${s.phase} (waiting on ${pendingActors(s).join(',')})`;
        break;
      }
      continue;
    }
    // Discards / robber first (they block), otherwise like random think delays.
    const urgent = acts.filter(([, a]) => a.type === 'discard');
    const [p, a] = urgent.length ? urgent[0] : acts[randInt(sim, acts.length)];
    if (!apply(p, a)) {
      const auto = autoAction(s, p);
      if (auto) apply(p, auto);
      else if (s.phase === 'main' && s.players[s.currentPlayer].id === p) apply(p, { type: 'endTurn' });
    }
    actions++;
    sinceRoll++;
  }
  const points: Record<PlayerId, number> = {};
  for (const p of s.players) points[p.id] = victoryPoints(s, p.id);
  return {
    winner: s.winner,
    winnerLevel: s.winner ? levels[s.winner] : null,
    actions,
    turns: s.turn,
    rolls: s.rush?.rolls ?? s.diceHistory.length,
    rejected,
    stalled,
    levels,
    points,
  };
}
