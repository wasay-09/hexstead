// A tiny stand-in engine for room/lobby/timer unit tests. It is NOT the rules:
// classic = preRoll → (rollDice) → main → (endTurn) → next player; rush = one
// phase where the server rolls. Enough surface to exercise the server.
import type { Engine } from '../src/engine';
import type {
  Action,
  ActionResult,
  GameEvent,
  GameMode,
  GameSettings,
  GameState,
  GameView,
  PlayerId,
  ResourceCounts,
  SystemAction,
} from '../src/types';

const zero = (): ResourceCounts => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 });

export function fakeDefaultSettings(mode: GameMode = 'classic'): GameSettings {
  return {
    mode,
    map: 'base',
    maxPlayers: 4,
    victoryPoints: 10,
    discardLimit: mode === 'rush' ? 9 : 7,
    dice: 'balanced',
    friendlyRobber: true,
    turnTimer: 60,
    rushDiceInterval: 5,
    hideBankCards: false,
    privateRoom: true,
  };
}

function clone<T>(x: T): T {
  return structuredClone(x);
}

export interface FakeEngine extends Engine {
  calls: { system: SystemAction[]; bot: PlayerId[] };
  /** Fake bot behaviour: normal, never acts, or always proposes an illegal move. */
  botMode: 'normal' | 'idle' | 'illegal';
  respondsToOffers: boolean;
  /** When set, the next roll (classic rollDice or rushRoll) makes these players owe a discard. */
  nextSevenDiscards: Record<PlayerId, number> | null;
  /** When true, voteRoll in the fake engine never rolls itself (server must). */
  engineRollsOnVotes: boolean;
}

export function makeFakeEngine(): FakeEngine {
  const fe: FakeEngine = {
    calls: { system: [], bot: [] },
    botMode: 'normal',
    respondsToOffers: true,
    nextSevenDiscards: null,
    engineRollsOnVotes: false,

    defaultSettings: fakeDefaultSettings,

    validateSettings(partial, current) {
      const s = { ...current, ...partial };
      if (partial.mode && partial.mode !== current.mode && partial.discardLimit === undefined) {
        s.discardLimit = fakeDefaultSettings(partial.mode).discardLimit;
      }
      if (s.mode !== 'classic' && s.mode !== 'rush') throw new Error('bad mode');
      if (s.map !== 'base' && s.map !== 'extended') throw new Error('bad map');
      if (s.mode === 'rush' && s.map !== 'base') throw new Error('Rush is base map only');
      const [lo, hi] = s.map === 'base' ? [2, 4] : [5, 6];
      if (!Number.isInteger(s.maxPlayers) || s.maxPlayers < lo || s.maxPlayers > hi) throw new Error('bad maxPlayers');
      if (!Number.isInteger(s.victoryPoints) || s.victoryPoints < 3 || s.victoryPoints > 20) throw new Error('bad victoryPoints');
      if (![15, 30, 60, 90, 120, 0].includes(s.turnTimer)) throw new Error('bad turnTimer');
      if (![5, 8, 10, 15, 20].includes(s.rushDiceInterval)) throw new Error('bad rushDiceInterval');
      return s;
    },

    createGame({ id, settings, players }) {
      const st = {
        id,
        settings,
        board: { layout: 'base', tiles: [], vertices: [], edges: [], ports: [] },
        players: players.map((p, i) => ({
          id: p.id,
          name: p.name,
          color: p.color,
          seat: i,
          resources: { brick: 1, lumber: 2, wool: 3, grain: 4, ore: 5 },
          devCards: ['knight'],
          devCardsBoughtThisTurn: [],
          playedKnights: 0,
          settlementsLeft: 5,
          citiesLeft: 4,
          roadsLeft: 15,
          hasLongestRoad: false,
          hasLargestArmy: false,
          longestRoadLength: 0,
          connected: true,
          stats: { resourcesGained: zero(), resourcesStolen: 0, resourcesLostToRobber: 0, devCardsBought: 0, tradesMade: 0 },
        })),
        bank: { brick: 19, lumber: 19, wool: 19, grain: 19, ore: 19 },
        devDeck: ['monopoly', 'knight'],
        robber: 0,
        buildings: {},
        roads: {},
        phase: settings.mode === 'rush' ? 'rush' : 'preRoll',
        setup: null,
        currentPlayer: 0,
        turn: 1,
        dice: null,
        diceState: { mode: settings.dice, balanced: null },
        diceHistory: [],
        pendingDiscards: {},
        freeRoads: {},
        devCardPlayedThisTurn: false,
        specialBuildQueue: [],
        specialBuilder: null,
        returnPhase: null,
        trades: [],
        winner: null,
        rush:
          settings.mode === 'rush'
            ? { nextRobberSeat: 0, robber: null, votes: [], devPlayedSinceRoll: {}, boughtSinceRoll: {}, rolls: 0 }
            : null,
        log: [],
        actionCounter: 0,
        rng: 1,
      } as unknown as GameState;
      return st;
    },

    applyAction(state, player, action: Action): ActionResult {
      const s = clone(state);
      const fail = (error: string): ActionResult => ({ ok: false, error, state, events: [] });
      const events: GameEvent[] = [];
      const cur = s.players[s.currentPlayer]?.id;
      const roll = () => {
        s.dice = [3, 4];
        s.diceHistory.push(7);
        events.push({ type: 'diceRolled', player, dice: [3, 4] });
        if (fe.nextSevenDiscards) {
          s.pendingDiscards = { ...fe.nextSevenDiscards };
          fe.nextSevenDiscards = null;
          if (s.phase !== 'rush') {
            s.returnPhase = 'main';
            s.phase = 'discard';
          }
        } else if (s.phase !== 'rush') s.phase = 'main';
      };
      switch (action.type) {
        case 'rollDice':
          if (s.phase !== 'preRoll' || player !== cur) return fail('not now');
          roll();
          break;
        case 'endTurn':
          if (s.phase !== 'main' || player !== cur) return fail('not now');
          events.push({ type: 'turnEnded', player });
          s.currentPlayer = (s.currentPlayer + 1) % s.players.length;
          s.turn++;
          s.phase = 'preRoll';
          events.push({ type: 'turnStarted', player: s.players[s.currentPlayer].id, turn: s.turn });
          break;
        case 'discard': {
          if (!s.pendingDiscards[player]) return fail('nothing to discard');
          delete s.pendingDiscards[player];
          events.push({ type: 'discarded', player, resources: action.resources, count: 1 });
          if (!Object.keys(s.pendingDiscards).length) {
            if (s.phase === 'discard') s.phase = 'moveRobber';
            else if (s.rush) s.rush.robber = { player: s.players[s.rush.nextRobberSeat].id, step: 'move', candidates: [] };
          }
          break;
        }
        case 'moveRobber':
          if (s.phase === 'moveRobber' && player === cur) s.phase = 'main';
          else if (s.rush?.robber?.player === player) s.rush.robber = null;
          else return fail('not your robber');
          s.robber = action.tile;
          events.push({ type: 'robberMoved', player, tile: action.tile });
          break;
        case 'voteRoll':
          if (!s.rush || s.phase !== 'rush') return fail('not rush');
          if (Object.keys(s.pendingDiscards).length || s.rush.robber) return fail('blocked');
          if (!s.rush.votes.includes(player)) s.rush.votes.push(player);
          events.push({ type: 'rollVoted', player, votes: s.rush.votes.length, needed: s.players.length });
          if (fe.engineRollsOnVotes && s.rush.votes.length === s.players.filter((p) => p.connected).length) {
            s.rush.votes = [];
            s.rush.rolls++;
            roll();
          }
          break;
        case 'offerTrade': {
          const id = `t${s.actionCounter}`;
          const offer = {
            id,
            from: player,
            give: action.give,
            get: action.get,
            to: s.players.filter((p) => p.id !== player).map((p) => p.id),
            responses: Object.fromEntries(s.players.filter((p) => p.id !== player).map((p) => [p.id, 'pending' as const])),
            counterTo: null,
            createdAt: s.actionCounter,
          };
          s.trades.push(offer);
          events.push({ type: 'tradeOffered', offer });
          break;
        }
        case 'respondTrade': {
          const o = s.trades.find((t) => t.id === action.offerId);
          if (!o || !o.to.includes(player)) return fail('no offer');
          o.responses[player] = action.response === 'accept' ? 'accepted' : 'declined';
          events.push({ type: 'tradeResponded', offerId: o.id, player, response: o.responses[player] as 'accepted' | 'declined' });
          break;
        }
        case 'cancelTrade': {
          const o = s.trades.find((t) => t.id === action.offerId);
          if (!o || o.from !== player) return fail('not yours');
          s.trades = s.trades.filter((t) => t !== o);
          events.push({ type: 'tradeCancelled', offerId: o.id, reason: 'cancelled' });
          break;
        }
        case 'buyDevCard':
          s.players.find((p) => p.id === player)!.devCards.push('victoryPoint');
          events.push({ type: 'devCardBought', player, card: 'victoryPoint' });
          break;
        case 'placeCity':
          // "win" shortcut for tests
          s.phase = 'gameOver';
          s.winner = player;
          events.push({ type: 'gameOver', winner: player, points: {} });
          break;
        default:
          return fail('unsupported in fake');
      }
      s.actionCounter++;
      return { ok: true, state: s, events };
    },

    applySystem(state, a: SystemAction): ActionResult {
      fe.calls.system.push(a);
      const s = clone(state);
      const events: GameEvent[] = [];
      switch (a.type) {
        case 'setConnected': {
          const p = s.players.find((pl) => pl.id === a.player);
          if (!p) return { ok: false, error: 'no player', state, events };
          p.connected = a.connected;
          break;
        }
        case 'rushRoll':
          if (!s.rush) return { ok: false, error: 'not rush', state, events };
          if (Object.keys(s.pendingDiscards).length || s.rush.robber) return { ok: false, error: 'blocked', state, events };
          s.rush.votes = [];
          s.rush.rolls++;
          s.dice = [3, 4];
          events.push({ type: 'diceRolled', player: 'p0', dice: [3, 4] });
          if (fe.nextSevenDiscards) {
            s.pendingDiscards = { ...fe.nextSevenDiscards };
            fe.nextSevenDiscards = null;
          }
          break;
        case 'expireTrade':
          s.trades = s.trades.filter((t) => t.id !== a.offerId);
          events.push({ type: 'tradeCancelled', offerId: a.offerId });
          break;
      }
      return { ok: true, state: s, events };
    },

    autoAction(state, player) {
      if (state.pendingDiscards[player]) return { type: 'discard', resources: { ...zero(), ore: 1 } };
      if (state.rush?.robber?.player === player) return { type: 'moveRobber', tile: 1 };
      const cur = state.players[state.currentPlayer]?.id;
      if (player !== cur) return null;
      if (state.phase === 'preRoll') return { type: 'rollDice' };
      if (state.phase === 'main') return { type: 'endTurn' };
      if (state.phase === 'moveRobber') return { type: 'moveRobber', tile: 1 };
      return null;
    },

    pendingActors(state) {
      const owing = Object.keys(state.pendingDiscards);
      if (owing.length) return owing;
      if (state.rush) return state.rush.robber ? [state.rush.robber.player] : [];
      if (state.phase === 'gameOver') return [];
      return [state.players[state.currentPlayer].id];
    },

    playerView(state, viewer): GameView {
      const me = state.players.find((p) => p.id === viewer);
      return {
        id: state.id,
        settings: state.settings,
        board: state.board,
        players: state.players.map((p) => ({
          id: p.id,
          name: p.name,
          color: p.color,
          seat: p.seat,
          resourceCount: Object.values(p.resources).reduce((a, b) => a + b, 0),
          devCardCount: p.devCards.length,
          playedKnights: p.playedKnights,
          settlementsLeft: p.settlementsLeft,
          citiesLeft: p.citiesLeft,
          roadsLeft: p.roadsLeft,
          hasLongestRoad: p.hasLongestRoad,
          hasLargestArmy: p.hasLargestArmy,
          longestRoadLength: p.longestRoadLength,
          publicVictoryPoints: 0,
          connected: p.connected,
        })),
        me: viewer,
        hand: me
          ? { resources: me.resources, devCards: me.devCards, devCardsBoughtThisTurn: me.devCardsBoughtThisTurn, victoryPoints: 0 }
          : null,
        bank: state.bank,
        devDeckCount: state.devDeck.length,
        robber: state.robber,
        buildings: state.buildings,
        roads: state.roads,
        phase: state.phase,
        setup: state.setup,
        currentPlayer: state.currentPlayer,
        turn: state.turn,
        dice: state.dice,
        diceHistory: state.diceHistory,
        pendingDiscards: state.pendingDiscards,
        freeRoads: state.freeRoads,
        devCardPlayedThisTurn: state.devCardPlayedThisTurn,
        specialBuildQueue: state.specialBuildQueue,
        specialBuilder: state.specialBuilder,
        rush: state.rush,
        trades: state.trades,
        winner: state.winner,
        deadline: null,
        log: [],
      };
    },

    botAction(view, _level, _rng) {
      // Minimal stand-in: discard, roll, answer offers with a decline, end turn.
      const me = view.me!;
      fe.calls.bot.push(me);
      if (fe.botMode === 'idle') return null;
      if (fe.botMode === 'illegal') return { type: 'placeRoad', edge: 999 };
      if (view.pendingDiscards[me]) return { type: 'discard', resources: { ...zero(), ore: 1 } };
      if (view.rush?.robber?.player === me) return { type: 'moveRobber', tile: 2 };
      const offer = view.trades.find((t) => t.to.includes(me) && t.responses[me] !== 'declined' && t.from !== me);
      if (offer && fe.respondsToOffers) return { type: 'respondTrade', offerId: offer.id, response: 'decline' };
      const cur = view.players[view.currentPlayer]?.id;
      if (cur !== me || view.settings.mode === 'rush') return null;
      if (view.phase === 'preRoll') return { type: 'rollDice' };
      if (view.phase === 'main') return { type: 'endTurn' };
      if (view.phase === 'moveRobber') return { type: 'moveRobber', tile: 2 };
      return null;
    },

    createBotRng: () => ({ rng: [1] }),

    redactEvent(e, viewer) {
      if (e.type === 'devCardBought' && e.player !== viewer) return { ...e, card: null };
      return e;
    },
  };
  return fe;
}
