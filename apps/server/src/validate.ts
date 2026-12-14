// Shape validation for untrusted client messages. Semantic checks (is this
// move legal?) are the engine's job; this only guarantees the engine and the
// room logic receive well-formed values.
import { PLAYER_COLORS, RESOURCES } from './types';
import type { Action, BotLevel, ClientMsg, GameSettings, PlayerColor, Resource, ResourceCounts } from './types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min = 0, max = 1_000_000): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max;
const isResource = (v: unknown): v is Resource => typeof v === 'string' && (RESOURCES as readonly string[]).includes(v);
export const isColor = (v: unknown): v is PlayerColor =>
  typeof v === 'string' && (PLAYER_COLORS as string[]).includes(v);

const isBotLevel = (v: unknown): v is BotLevel => v === 'easy' || v === 'medium' || v === 'hard';

class Invalid extends Error {}
function fail(msg: string): never {
  throw new Invalid(msg);
}

function counts(v: unknown): ResourceCounts {
  if (!isObj(v)) fail('resources must be an object');
  const out = {} as ResourceCounts;
  for (const r of RESOURCES) out[r] = 0;
  for (const [k, n] of Object.entries(v)) {
    if (!isResource(k)) fail(`unknown resource ${k}`);
    if (!isInt(n, 0, 99)) fail('resource counts must be integers 0–99');
    out[k] = n;
  }
  return out;
}

function playerId(v: unknown): string {
  if (!isStr(v, 32) || v.length === 0) fail('bad player id');
  return v;
}

/** Returns a clean copy of the action or throws. */
export function parseAction(v: unknown): Action {
  if (!isObj(v) || typeof v.type !== 'string') fail('action must have a type');
  switch (v.type) {
    case 'placeSettlement':
    case 'placeCity':
      if (!isInt(v.vertex, 0, 10_000)) fail('bad vertex');
      return { type: v.type, vertex: v.vertex };
    case 'placeRoad':
      if (!isInt(v.edge, 0, 10_000)) fail('bad edge');
      return { type: 'placeRoad', edge: v.edge };
    case 'moveRobber':
      if (!isInt(v.tile, 0, 10_000)) fail('bad tile');
      return { type: 'moveRobber', tile: v.tile };
    case 'steal':
      return { type: 'steal', victim: playerId(v.victim) };
    case 'discard':
      return { type: 'discard', resources: counts(v.resources) };
    case 'rollDice':
    case 'buyDevCard':
    case 'playKnight':
    case 'playRoadBuilding':
    case 'endTurn':
    case 'requestSpecialBuild':
    case 'voteRoll':
      return { type: v.type };
    case 'playYearOfPlenty': {
      const rs = v.resources;
      if (!Array.isArray(rs) || rs.length !== 2 || !rs.every(isResource)) fail('year of plenty needs 2 resources');
      return { type: 'playYearOfPlenty', resources: [rs[0], rs[1]] };
    }
    case 'playMonopoly':
      if (!isResource(v.resource)) fail('bad resource');
      return { type: 'playMonopoly', resource: v.resource };
    case 'bankTrade':
      return { type: 'bankTrade', give: counts(v.give), get: counts(v.get) };
    case 'offerTrade': {
      const a: Extract<Action, { type: 'offerTrade' }> = { type: 'offerTrade', give: counts(v.give), get: counts(v.get) };
      if (v.to !== undefined && v.to !== null) {
        if (!Array.isArray(v.to) || v.to.length > 8) fail('bad trade recipients');
        a.to = v.to.map(playerId);
      }
      if (v.counterTo !== undefined && v.counterTo !== null) {
        if (!isStr(v.counterTo, 64)) fail('bad counterTo');
        a.counterTo = v.counterTo;
      }
      return a;
    }
    case 'respondTrade':
      if (!isStr(v.offerId, 64)) fail('bad offer id');
      if (v.response !== 'accept' && v.response !== 'decline') fail('bad response');
      return { type: 'respondTrade', offerId: v.offerId, response: v.response };
    case 'confirmTrade':
      if (!isStr(v.offerId, 64)) fail('bad offer id');
      return { type: 'confirmTrade', offerId: v.offerId, withPlayer: playerId(v.withPlayer) };
    case 'cancelTrade':
      if (!isStr(v.offerId, 64)) fail('bad offer id');
      return { type: 'cancelTrade', offerId: v.offerId };
    default:
      fail(`unknown action ${String(v.type).slice(0, 40)}`);
  }
}

const SETTING_KEYS: Record<keyof GameSettings, 'string' | 'number' | 'boolean'> = {
  mode: 'string',
  map: 'string',
  maxPlayers: 'number',
  victoryPoints: 'number',
  discardLimit: 'number',
  dice: 'string',
  friendlyRobber: 'boolean',
  turnTimer: 'number',
  rushDiceInterval: 'number',
  hideBankCards: 'boolean',
  privateRoom: 'boolean',
};

/** Keeps only known keys of the right primitive type; the engine validates ranges. */
export function parseSettings(v: unknown): Partial<GameSettings> {
  if (v === undefined || v === null) return {};
  if (!isObj(v)) fail('settings must be an object');
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    const want = SETTING_KEYS[k as keyof GameSettings];
    if (!want) fail(`unknown setting ${k.slice(0, 40)}`);
    if (typeof val !== want) fail(`setting ${k} must be a ${want}`);
    if (want === 'number' && !Number.isFinite(val as number)) fail(`setting ${k} must be finite`);
    if (want === 'string' && (val as string).length > 20) fail(`setting ${k} too long`);
    out[k] = val;
  }
  return out as Partial<GameSettings>;
}

export function cleanName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim() : '';
  return s.slice(0, 20) || 'Player';
}

export type ParseResult = { ok: true; msg: ClientMsg } | { ok: false; error: string; seq?: number };

/** Parse + validate one raw frame. Never throws. */
export function parseClientMsg(raw: string): ParseResult {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid JSON' };
  }
  try {
    if (!isObj(v) || typeof v.t !== 'string') fail('message must be an object with a string `t`');
    switch (v.t) {
      case 'hello':
        if (v.token !== null && v.token !== undefined && !isStr(v.token, 128)) fail('bad token');
        if (v.name !== undefined && !isStr(v.name, 100)) fail('bad name');
        return {
          ok: true,
          msg: { t: 'hello', token: (v.token as string) ?? null, ...(v.name !== undefined ? { name: v.name as string } : {}) },
        };
      case 'createRoom':
        if (!isStr(v.name, 100)) fail('name required');
        return { ok: true, msg: { t: 'createRoom', name: v.name, settings: parseSettings(v.settings) } };
      case 'joinRoom':
        if (!isStr(v.code, 16)) fail('code required');
        if (!isStr(v.name, 100)) fail('name required');
        return { ok: true, msg: { t: 'joinRoom', code: v.code, name: v.name } };
      case 'spectate':
        if (!isStr(v.code, 16)) fail('code required');
        return { ok: true, msg: { t: 'spectate', code: v.code } };
      case 'leaveRoom':
      case 'listRooms':
      case 'startGame':
      case 'rematch':
        return { ok: true, msg: { t: v.t } };
      case 'updateSettings':
        return { ok: true, msg: { t: 'updateSettings', settings: parseSettings(v.settings) } };
      case 'setColor':
        if (!isColor(v.color)) fail('bad color');
        return { ok: true, msg: { t: 'setColor', color: v.color } };
      case 'setReady':
        if (typeof v.ready !== 'boolean') fail('ready must be boolean');
        return { ok: true, msg: { t: 'setReady', ready: v.ready } };
      case 'kick':
        return { ok: true, msg: { t: 'kick', player: playerId(v.player) } };
      case 'addBot':
        if (!isBotLevel(v.level)) fail('level must be easy, medium or hard');
        return { ok: true, msg: { t: 'addBot', level: v.level } };
      case 'setBotLevel':
        if (!isBotLevel(v.level)) fail('level must be easy, medium or hard');
        return { ok: true, msg: { t: 'setBotLevel', player: playerId(v.player), level: v.level } };
      case 'chat':
        if (!isStr(v.text, 2000)) fail('text required');
        return { ok: true, msg: { t: 'chat', text: v.text } };
      case 'action': {
        const seq = isInt(v.seq, 0, Number.MAX_SAFE_INTEGER) ? v.seq : undefined;
        if (seq === undefined) fail('action needs an integer seq');
        try {
          return { ok: true, msg: { t: 'action', seq, action: parseAction(v.action) } };
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : 'bad action', seq };
        }
      }
      default:
        fail(`unknown message type ${String(v.t).slice(0, 40)}`);
    }
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    return { ok: false, error: 'bad message' };
  }
}
