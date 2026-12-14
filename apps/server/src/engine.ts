// The only module that touches the real engine. Everything else talks to the
// `Engine` interface so tests can inject a fake.
import type {
  Action,
  BotLevel,
  ActionResult,
  GameEvent,
  GameMode,
  GameSettings,
  GameState,
  GameView,
  PlayerColor,
  PlayerId,
  SystemAction,
} from './types';

export interface CreateGameOpts {
  id: string;
  seed: number | string;
  settings: GameSettings;
  players: { id: PlayerId; name: string; color: PlayerColor }[];
}

export interface Engine {
  defaultSettings(mode?: GameMode): GameSettings;
  /** Returns the merged, validated settings or throws an Error with a user-facing message. */
  validateSettings(partial: Partial<GameSettings>, current: GameSettings): GameSettings;
  createGame(opts: CreateGameOpts): GameState;
  applyAction(state: GameState, player: PlayerId, action: Action): ActionResult;
  applySystem(state: GameState, action: SystemAction): ActionResult;
  autoAction(state: GameState, player: PlayerId): Action | null;
  pendingActors(state: GameState): PlayerId[];
  playerView(state: GameState, viewer: PlayerId | null): GameView;
  redactEvent(event: GameEvent, viewer: PlayerId | null): GameEvent;
  /** One bot decision from the bot's own redacted view (null = nothing to do now). */
  botAction(view: GameView, level: BotLevel, rng: BotRng): Action | null;
  /** A fresh RNG for a bot (seeded with server entropy). */
  createBotRng(seed: string): BotRng;
}

/** Opaque per-bot RNG state (the engine's `Rng`). */
export type BotRng = { rng: number[] };

type AnyFn = (...args: any[]) => any;

/**
 * Wrap a raw engine module. `validateSettings` is normalised: the engine may
 * return settings, `{ok, settings, error}`, `{settings, errors}` or throw.
 */
export function adaptEngine(mod: Record<string, unknown>): Engine {
  const need = [
    'defaultSettings',
    'validateSettings',
    'createGame',
    'applyAction',
    'applySystem',
    'autoAction',
    'pendingActors',
    'playerView',
    'redactEvent',
    'botAction',
    'seedFrom',
  ];
  const missing = need.filter((k) => typeof mod[k] !== 'function');
  if (missing.length) throw new Error(`engine is missing exports: ${missing.join(', ')}`);
  const f = (k: string) => mod[k] as AnyFn;
  return {
    defaultSettings: (mode) => f('defaultSettings')(mode),
    validateSettings(partial, current) {
      const r = f('validateSettings')(partial, current);
      if (r && typeof r === 'object') {
        if ('ok' in r && r.ok === false) throw new Error(String(r.error ?? 'invalid settings'));
        if (Array.isArray(r.errors) && r.errors.length) throw new Error(String(r.errors[0]));
        if (typeof r.error === 'string' && r.error) throw new Error(r.error);
        if ('settings' in r && r.settings && typeof r.settings === 'object') return r.settings as GameSettings;
        return r as GameSettings;
      }
      throw new Error('invalid settings');
    },
    createGame: (opts) => f('createGame')(opts),
    applyAction: (s, p, a) => f('applyAction')(s, p, a),
    applySystem: (s, a) => f('applySystem')(s, a),
    autoAction: (s, p) => f('autoAction')(s, p) ?? null,
    pendingActors: (s) => f('pendingActors')(s) ?? [],
    playerView: (s, v) => f('playerView')(s, v),
    redactEvent: (e, v) => f('redactEvent')(e, v),
    botAction: (view, level, rng) => f('botAction')(view, level, rng) ?? null,
    createBotRng: (seed) => ({ rng: f('seedFrom')(seed) }),
  };
}

/** Load the real engine (`@hexstead/engine`). Dynamic so tests can run without it. */
export async function loadEngine(): Promise<Engine> {
  const mod = (await import('@hexstead/engine')) as Record<string, unknown>;
  return adaptEngine(mod);
}
