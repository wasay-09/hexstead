import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lobby } from './helpers';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function autoEvents(c: { all: (t: 'events') => { events: any[] }[] }) {
  return c.all('events').flatMap((m) => m.events.filter((e) => e.type === 'autoAction'));
}

describe('classic timers', () => {
  it('turn timeout: auto roll then end turn, deadline in view', () => {
    const { host, others, room } = lobby(2, { turnTimer: 30 });
    host.send({ t: 'startGame' });
    const view = host.last('game').view;
    expect(view.deadline).toBe(Date.now() + 30_000);
    vi.advanceTimersByTime(29_999);
    expect(room().game!.turn).toBe(1);
    vi.advanceTimersByTime(1);
    expect(room().game!.turn).toBe(2);
    expect(autoEvents(others[0]).map((e) => e.action)).toEqual(['rollDice', 'endTurn']);
    expect(autoEvents(others[0])[0].player).toBe('p0');
    expect(others[0].last('game').view.deadline).toBe(Date.now() + 30_000);
  });

  it('turn timer runs across preRoll and main (no reset on roll)', () => {
    const { host, room } = lobby(2, { turnTimer: 30 });
    host.send({ t: 'startGame' });
    vi.advanceTimersByTime(10_000);
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    expect(host.last('game').view.deadline).toBe(Date.now() + 20_000);
    vi.advanceTimersByTime(20_000);
    expect(room().game!.turn).toBe(2);
  });

  it('no timers when turnTimer = 0', () => {
    const { host, room } = lobby(2, { turnTimer: 0 });
    host.send({ t: 'startGame' });
    expect(host.last('game').view.deadline).toBeNull();
    vi.advanceTimersByTime(3_600_000);
    expect(room().game!.turn).toBe(1);
  });

  it('discard timer max(15s, T/2); turn timer pauses meanwhile; disconnected players are auto-played', () => {
    const { host, others, engine, room } = lobby(3, { turnTimer: 60 });
    host.send({ t: 'startGame' });
    vi.advanceTimersByTime(20_000); // 40 s left on the turn
    others[1].drop(); // disconnected players still get auto-actions
    engine.nextSevenDiscards = { p1: 4, p2: 5 };
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    expect(room().game!.phase).toBe('discard');
    expect(host.last('game').view.deadline).toBe(Date.now() + 30_000);
    vi.advanceTimersByTime(10_000);
    others[0].send({ t: 'action', seq: 1, action: { type: 'discard', resources: { ore: 4 } } });
    // only the disconnected p2 still owes: the offline grace takes over
    expect(host.last('game').view.deadline).toBe(Date.now() + 5_000);
    vi.advanceTimersByTime(5_000);
    const autos = autoEvents(host);
    expect(autos).toEqual([{ type: 'autoAction', player: 'p2', action: 'discard' }]);
    expect(room().game!.phase).toBe('moveRobber');
    // robber timer (sub): host moves it, then the paused turn timer resumes with 40 s
    host.send({ t: 'action', seq: 2, action: { type: 'moveRobber', tile: 3 } });
    expect(room().game!.phase).toBe('main');
    expect(host.last('game').view.deadline).toBe(Date.now() + 40_000);
  });

  it('turn timeout that rolls a 7 does not grant a fresh turn afterwards', () => {
    const { host, engine, room } = lobby(2, { turnTimer: 30 });
    host.send({ t: 'startGame' });
    engine.nextSevenDiscards = { p1: 4 };
    vi.advanceTimersByTime(30_000);
    expect(room().game!.phase).toBe('discard');
    vi.advanceTimersByTime(15_000); // discard auto
    expect(room().game!.phase).toBe('moveRobber');
    vi.advanceTimersByTime(15_000); // robber auto
    expect(room().game!.phase).toBe('main');
    vi.advanceTimersByTime(1); // turn already expired → end turn immediately
    expect(room().game!.turn).toBe(2);
  });

  it('timers stop at game over', () => {
    const { host, room } = lobby(2, { turnTimer: 30 });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'placeCity', vertex: 1 } });
    expect(room().status).toBe('finished');
    expect(host.last('game').view.deadline).toBeNull();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // only the hub gc interval
  });
});

describe('rush timers', () => {
  it('rolls every rushDiceInterval seconds', () => {
    const { host, room } = lobby(2, { mode: 'rush', rushDiceInterval: 8 });
    host.send({ t: 'startGame' });
    expect(host.last('game').view.deadline).toBe(Date.now() + 8_000);
    vi.advanceTimersByTime(8_000);
    expect(room().game!.rush!.rolls).toBe(1);
    vi.advanceTimersByTime(8_000 * 3);
    expect(room().game!.rush!.rolls).toBe(4);
    expect(host.last('game').view.deadline).toBe(Date.now() + 8_000);
  });

  it('dice timer paused while a discard or robber move is pending', () => {
    const { host, others, engine, room } = lobby(2, { mode: 'rush', rushDiceInterval: 10 });
    host.send({ t: 'startGame' });
    engine.nextSevenDiscards = { p1: 5 };
    vi.advanceTimersByTime(10_000);
    expect(room().game!.pendingDiscards).toEqual({ p1: 5 });
    expect(host.last('game').view.deadline).toBe(Date.now() + 15_000); // discard timer shown
    vi.advanceTimersByTime(15_000);
    expect(autoEvents(host)).toEqual([{ type: 'autoAction', player: 'p1', action: 'discard' }]);
    expect(room().game!.rush!.robber?.player).toBe('p0');
    expect(room().game!.rush!.rolls).toBe(1); // no roll while blocked
    expect(host.last('game').view.deadline).toBe(Date.now() + 15_000); // robber timer
    vi.advanceTimersByTime(5_000);
    host.send({ t: 'action', seq: 1, action: { type: 'moveRobber', tile: 2 } });
    // resumes dice timer (fresh interval: the 7 consumed the previous one)
    expect(others[0].last('game').view.deadline).toBe(Date.now() + 10_000);
    vi.advanceTimersByTime(10_000);
    expect(room().game!.rush!.rolls).toBe(2);
  });

  it('robber timeout auto-moves', () => {
    const { host, engine, room } = lobby(2, { mode: 'rush' });
    host.send({ t: 'startGame' });
    engine.nextSevenDiscards = { p1: 5 };
    vi.advanceTimersByTime(5_000); // roll → p1 owes a discard
    vi.advanceTimersByTime(15_000); // auto discard → p0 must move the robber
    expect(room().game!.rush!.robber?.player).toBe('p0');
    vi.advanceTimersByTime(15_000); // auto robber move
    expect(room().game!.rush!.robber).toBeNull();
    expect(autoEvents(host).map((e) => e.action)).toEqual(['discard', 'moveRobber']);
  });

  it('voteRoll: server rolls immediately when all connected players voted', () => {
    const { host, others, engine, room } = lobby(3, { mode: 'rush', rushDiceInterval: 20 });
    host.send({ t: 'startGame' });
    others[1].drop(); // p2 disconnected: only p0 and p1 need to vote
    host.send({ t: 'action', seq: 1, action: { type: 'voteRoll' } });
    expect(room().game!.rush!.rolls).toBe(0);
    others[0].send({ t: 'action', seq: 1, action: { type: 'voteRoll' } });
    expect(room().game!.rush!.rolls).toBe(1);
    expect(engine.calls.system.filter((a) => a.type === 'rushRoll')).toHaveLength(1);
    const evs = host.last('events').events.map((e) => e.type);
    expect(evs).toEqual(['rollVoted', 'diceRolled']);
    expect(host.last('game').view.deadline).toBe(Date.now() + 20_000);
  });

  it('voteRoll: if the engine already rolled, the server does not roll again', () => {
    const { host, others, engine, room } = lobby(2, { mode: 'rush' });
    engine.engineRollsOnVotes = true;
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'voteRoll' } });
    others[0].send({ t: 'action', seq: 1, action: { type: 'voteRoll' } });
    expect(room().game!.rush!.rolls).toBe(1);
    expect(engine.calls.system.filter((a) => a.type === 'rushRoll')).toHaveLength(0);
  });

  it('a disconnect that completes the vote triggers the roll', () => {
    const { host, others, room } = lobby(2, { mode: 'rush', rushDiceInterval: 20 });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'voteRoll' } });
    others[0].drop();
    expect(room().game!.rush!.rolls).toBe(1);
  });

  it('trade offers expire after 10 s', () => {
    const { host, room, engine } = lobby(2, { mode: 'rush', rushDiceInterval: 20 });
    host.send({ t: 'startGame' });
    host.send({ t: 'action', seq: 1, action: { type: 'offerTrade', give: { ore: 1 }, get: { wool: 1 } } });
    expect(room().game!.trades).toHaveLength(1);
    vi.advanceTimersByTime(9_999);
    expect(room().game!.trades).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(room().game!.trades).toHaveLength(0);
    expect(engine.calls.system).toContainEqual({ type: 'expireTrade', offerId: 't0' });
    expect(host.last('events').events).toContainEqual({ type: 'tradeCancelled', offerId: 't0' });
  });
});
