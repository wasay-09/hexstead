import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lobby, FakeClient } from './helpers';

const FAST = { botThinkMs: [100, 100] as [number, number], botQuickMs: [50, 50] as [number, number], botReplyMs: [1000, 1000] as [number, number] };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function events(c: { all: (t: 'events') => { events: any[] }[] }) {
  return c.all('events').flatMap((m) => m.events);
}

describe('bots in the lobby', () => {
  it('host adds a bot: seated, always ready and connected, original name with a bot badge', () => {
    const { host, others, room } = lobby(2);
    host.send({ t: 'addBot', level: 'hard' });
    const info = host.room();
    expect(info.players).toHaveLength(3);
    const bot = info.players[2];
    expect(bot).toMatchObject({ bot: 'hard', ready: true, connected: true, isHost: false });
    expect(bot.name).toMatch(/^[A-Z][a-z]+ \(bot\)$/);
    expect(others[0].room().players[2].bot).toBe('hard');
    expect(room().seats[2].clientId).toMatch(/^bot:/);
    expect(room().seats[2].session).toBeNull();
    // humans have no bot field
    expect(info.players[0].bot).toBeUndefined();
  });

  it('only the host may add / change / remove bots, only in the lobby, and not beyond maxPlayers', () => {
    const { host, others } = lobby(2, { maxPlayers: 3 });
    others[0].send({ t: 'addBot', level: 'easy' });
    expect(others[0].last('error').message).toMatch(/host/);
    host.send({ t: 'addBot', level: 'easy' });
    const botId = host.room().players[2].id;
    host.send({ t: 'addBot', level: 'easy' });
    expect(host.last('error').message).toMatch(/full/);
    others[0].send({ t: 'setBotLevel', player: botId, level: 'hard' });
    expect(others[0].last('error').message).toMatch(/host/);
    host.send({ t: 'setBotLevel', player: botId, level: 'medium' });
    expect(host.room().players[2].bot).toBe('medium');
    host.send({ t: 'setBotLevel', player: 'p1', level: 'medium' });
    expect(host.last('error').message).toMatch(/No such bot/);
    host.send({ t: 'addBot', level: 'legendary' } as any);
    expect(host.last('error').message).toMatch(/level/);
    host.send({ t: 'kick', player: botId });
    expect(host.room().players.map((p) => p.id)).toEqual(['p0', 'p1']);
    host.send({ t: 'addBot', level: 'easy' });
    host.send({ t: 'startGame' });
    host.send({ t: 'addBot', level: 'easy' });
    expect(host.last('error').message).toMatch(/lobby/);
  });

  it('bot names are unique; settings changes keep bots ready; bots are not marked offline at start', () => {
    const { host, engine, room } = lobby(1, { maxPlayers: 4 });
    for (let i = 0; i < 3; i++) host.send({ t: 'addBot', level: 'medium' });
    const names = host.room().players.map((p) => p.name);
    expect(new Set(names).size).toBe(4);
    host.send({ t: 'updateSettings', settings: { victoryPoints: 8 } });
    expect(host.room().players.slice(1).every((p) => p.ready)).toBe(true);
    host.send({ t: 'startGame' });
    expect(room().status).toBe('playing');
    expect(engine.calls.system.filter((a) => a.type === 'setConnected')).toEqual([]);
    expect(room().game!.players.every((p) => p.connected)).toBe(true);
  });

  it('rematch keeps the bots in their seats', () => {
    const { host, room } = lobby(1);
    host.send({ t: 'addBot', level: 'easy' });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'placeCity', vertex: 1 } }); // fake engine: win
    expect(room().status).toBe('finished');
    host.send({ t: 'rematch' });
    const info = host.room();
    expect(info.status).toBe('lobby');
    expect(info.players.map((p) => [p.id, p.bot ?? null, p.ready])).toEqual([
      ['p0', null, false],
      ['p1', 'easy', true],
    ]);
  });
});

describe('bot driver', () => {
  it('bots take their turns through the normal action path, with a think delay', () => {
    const { host, room } = lobby(1, { turnTimer: 0 }, FAST);
    host.send({ t: 'addBot', level: 'easy' });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    host.send({ t: 'action', seq: 2, action: { type: 'endTurn' } });
    expect(room().game!.currentPlayer).toBe(1);
    host.clear();
    vi.advanceTimersByTime(99);
    expect(room().game!.phase).toBe('preRoll');
    vi.advanceTimersByTime(1);
    expect(room().game!.phase).toBe('main');
    vi.advanceTimersByTime(100);
    expect(room().game!.currentPlayer).toBe(0);
    const evs = events(host).map((e) => e.type);
    expect(evs).toEqual(['diceRolled', 'turnEnded', 'turnStarted']);
    expect(events(host).some((e) => e.type === 'autoAction')).toBe(false);
  });

  it('bots answer human trade offers after ~1–2 s', () => {
    const { host, room } = lobby(1, { mode: 'rush', rushDiceInterval: 20 }, FAST);
    host.send({ t: 'addBot', level: 'medium' });
    host.send({ t: 'addBot', level: 'medium' });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'offerTrade', give: { ore: 1 }, get: { wool: 1 } } });
    const offer = room().game!.trades[0];
    vi.advanceTimersByTime(999);
    expect(Object.values(room().game!.trades[0].responses)).toEqual(['pending', 'pending']);
    vi.advanceTimersByTime(1);
    expect(room().game!.trades.find((t) => t.id === offer.id)!.responses).toEqual({ p1: 'declined', p2: 'declined' });
  });

  it('a bot whose decision is rejected falls back to the timeout default and never stalls', () => {
    const { host, engine, room } = lobby(1, { turnTimer: 0 }, FAST);
    host.send({ t: 'addBot', level: 'hard' });
    host.send({ t: 'startGame' });
    engine.botMode = 'illegal';
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    host.send({ t: 'action', seq: 2, action: { type: 'endTurn' } });
    vi.advanceTimersByTime(1000);
    expect(room().game!.currentPlayer).toBe(0);
    expect(room().game!.turn).toBe(3);
    const autos = events(host).filter((e) => e.type === 'autoAction');
    expect(autos.map((e) => e.action)).toEqual(['rollDice', 'endTurn']);
  });

  it('a bot with nothing to say while the game waits on it is played by the default', () => {
    const { host, engine, room } = lobby(1, { turnTimer: 0 }, FAST);
    host.send({ t: 'addBot', level: 'easy' });
    host.send({ t: 'startGame' });
    engine.botMode = 'idle';
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    host.send({ t: 'action', seq: 2, action: { type: 'endTurn' } });
    vi.advanceTimersByTime(2000);
    expect(room().game!.currentPlayer).toBe(0);
  });

  it('bot offers nobody accepts are cancelled by the server after botOfferMs', () => {
    const { host, room, hub } = lobby(1, { mode: 'rush', rushDiceInterval: 20 }, { ...FAST, botOfferMs: 3000 });
    host.send({ t: 'addBot', level: 'hard' });
    host.send({ t: 'startGame' });
    const engine = hub.engine as any;
    engine.respondsToOffers = false;
    // Simulate a bot offer through the engine (as the driver would apply it).
    (room() as any).applyFor('p1', { type: 'offerTrade', give: { ore: 1 }, get: { wool: 1 } });
    expect(room().game!.trades).toHaveLength(1);
    vi.advanceTimersByTime(2999);
    expect(room().game!.trades).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(room().game!.trades).toHaveLength(0);
    expect(events(host).some((e) => e.type === 'tradeCancelled' && e.reason === 'cancelled')).toBe(true);
  });

  it('bots pause while no human player is connected, and resume on reconnect', () => {
    const { host, hub, room } = lobby(1, { turnTimer: 0 }, FAST);
    host.send({ t: 'addBot', level: 'easy' });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    host.send({ t: 'action', seq: 2, action: { type: 'endTurn' } });
    host.drop();
    vi.advanceTimersByTime(60_000);
    expect(room().game!.currentPlayer).toBe(1);
    expect(room().game!.phase).toBe('preRoll');
    const back = new FakeClient(hub);
    back.hello(host.token);
    vi.advanceTimersByTime(200);
    expect(room().game!.currentPlayer).toBe(0);
  });
});

describe('offline players (grace)', () => {
  it('a disconnected player is auto-played after the 5 s grace, and the deadline shows it', () => {
    const { host, others, room } = lobby(2, { turnTimer: 60 });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    host.send({ t: 'action', seq: 2, action: { type: 'endTurn' } });
    expect(host.last('game').view.deadline).toBe(Date.now() + 60_000);
    others[0].drop();
    expect(host.last('game').view.deadline).toBe(Date.now() + 5_000);
    vi.advanceTimersByTime(5_000);
    expect(room().game!.turn).toBe(3);
    expect(events(host).filter((e) => e.type === 'autoAction').map((e) => e.action)).toEqual(['rollDice', 'endTurn']);
    expect(host.last('game').view.deadline).toBe(Date.now() + 60_000);
  });

  it('with no turn timer an offline player still does not stall the game', () => {
    const { host, others, room } = lobby(2, { turnTimer: 0 });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    host.send({ t: 'action', seq: 2, action: { type: 'endTurn' } });
    expect(host.last('game').view.deadline).toBeNull();
    others[0].drop();
    expect(host.last('game').view.deadline).toBe(Date.now() + 5_000);
    vi.advanceTimersByTime(5_000);
    expect(room().game!.currentPlayer).toBe(0);
    expect(host.last('game').view.deadline).toBeNull();
  });

  it('reconnecting during the grace restores the normal remaining timer', () => {
    const { host, others, hub, room } = lobby(2, { turnTimer: 60 });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    host.send({ t: 'action', seq: 2, action: { type: 'endTurn' } });
    const turnEnd = Date.now() + 60_000;
    vi.advanceTimersByTime(10_000);
    others[0].drop();
    vi.advanceTimersByTime(3_000);
    const back = new FakeClient(hub);
    back.hello(others[0].token);
    expect(back.last('game').view.deadline).toBe(turnEnd);
    vi.advanceTimersByTime(10_000);
    expect(room().game!.turn).toBe(2);
    vi.advanceTimersByTime(turnEnd - Date.now());
    expect(room().game!.turn).toBe(3);
  });

  it('the grace never extends a timer that is about to run out anyway', () => {
    const { host, others } = lobby(2, { turnTimer: 30 });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    host.send({ t: 'action', seq: 2, action: { type: 'endTurn' } });
    vi.advanceTimersByTime(28_000);
    others[0].drop();
    expect(host.last('game').view.deadline).toBe(Date.now() + 2_000);
  });

  it('only offline players being waited on: an online player owing a discard keeps the normal timer', () => {
    const { host, others, engine, room } = lobby(3, { turnTimer: 60 });
    host.send({ t: 'startGame' });
    others[1].drop();
    engine.nextSevenDiscards = { p1: 4, p2: 4 };
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    expect(room().game!.phase).toBe('discard');
    expect(host.last('game').view.deadline).toBe(Date.now() + 30_000);
  });

  it('rush: a discard owed by an offline player resolves after the grace', () => {
    const { host, others, engine, room } = lobby(2, { mode: 'rush', rushDiceInterval: 5 });
    host.send({ t: 'startGame' });
    others[0].drop();
    engine.nextSevenDiscards = { p1: 5 };
    vi.advanceTimersByTime(5_000);
    expect(room().game!.pendingDiscards).toEqual({ p1: 5 });
    expect(host.last('game').view.deadline).toBe(Date.now() + 5_000);
    vi.advanceTimersByTime(5_000);
    expect(room().game!.pendingDiscards).toEqual({});
    expect(room().game!.rush!.robber?.player).toBe('p0');
  });
});

describe('nobody playing: pause, then close', () => {
  it('pauses turn timers while no human player is connected and resumes with the remaining time', () => {
    const { host, others, hub, room } = lobby(2, { turnTimer: 30 });
    host.send({ t: 'startGame' });
    vi.advanceTimersByTime(10_000); // 20 s left for p0
    host.drop();
    others[0].drop();
    vi.advanceTimersByTime(4 * 60_000);
    expect(room().game!.turn).toBe(1);
    const back = new FakeClient(hub);
    back.hello(others[0].token);
    // p0 is still offline → offline grace, capped by the 20 s left
    expect(back.last('game').view.deadline).toBe(Date.now() + 5_000);
    const host2 = new FakeClient(hub);
    host2.hello(host.token);
    expect(host2.last('game').view.deadline).toBe(Date.now() + 20_000);
    vi.advanceTimersByTime(19_999);
    expect(room().game!.turn).toBe(1);
    vi.advanceTimersByTime(1);
    expect(room().game!.turn).toBe(2);
  });

  it('rush dice and trade expiry are paused too', () => {
    const { host, others, hub, room } = lobby(2, { mode: 'rush', rushDiceInterval: 20 });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'offerTrade', give: { ore: 1 }, get: { wool: 1 } } });
    vi.advanceTimersByTime(4_000);
    host.drop();
    others[0].drop();
    vi.advanceTimersByTime(60_000);
    expect(room().game!.rush!.rolls).toBe(0);
    expect(room().game!.trades).toHaveLength(1);
    const back = new FakeClient(hub);
    back.hello(host.token);
    expect(back.last('game').view.deadline).toBe(Date.now() + 16_000);
    vi.advanceTimersByTime(5_999);
    expect(room().game!.trades).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(room().game!.trades).toHaveLength(0);
    vi.advanceTimersByTime(9_999);
    expect(room().game!.rush!.rolls).toBe(0);
    vi.advanceTimersByTime(1);
    expect(room().game!.rush!.rolls).toBe(1);
  });

  it('a spectator keeps the room alive but the game stays paused', () => {
    const { host, others, hub, room, code, client } = lobby(2, { turnTimer: 30 });
    host.send({ t: 'startGame' });
    const spec = client('Watcher');
    spec.send({ t: 'spectate', code });
    host.drop();
    others[0].drop();
    vi.advanceTimersByTime(20 * 60_000);
    expect(hub.rooms.has(code)).toBe(true);
    expect(room().game!.turn).toBe(1);
  });

  it('closes the room (game ended, timers cleared) when no human returns within 5 minutes', () => {
    const { host, others, hub, room, code } = lobby(2, { turnTimer: 30 });
    host.send({ t: 'addBot', level: 'easy' });
    host.send({ t: 'startGame' });
    const r = room();
    host.drop();
    others[0].drop();
    vi.advanceTimersByTime(5 * 60_000 - 1);
    expect(hub.rooms.has(code)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(hub.rooms.has(code)).toBe(false);
    expect(r.status).toBe('finished');
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // only the hub gc interval
  });
});
