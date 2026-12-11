import { describe, expect, it } from 'vitest';
import { FakeClient, lobby } from './helpers';

describe('reconnect', () => {
  it('token restores room + seat and immediately sends room, game and chatHistory', () => {
    const { host, others, hub, engine } = lobby(3);
    host.send({ t: 'startGame' });
    host.send({ t: 'chat', text: 'good luck' });
    const b = others[0];
    b.drop();
    expect(engine.calls.system).toContainEqual({ type: 'setConnected', player: 'p1', connected: false });
    expect(host.room().players[1].connected).toBe(false);
    expect(host.last('game').view.players[1].connected).toBe(false);

    const b2 = new FakeClient(hub);
    b2.hello(b.token);
    const types = b2.msgs.map((m) => m.t);
    expect(types[0]).toBe('welcome');
    expect(types).toContain('room');
    expect(types).toContain('game');
    expect(types).toContain('chatHistory');
    expect(b2.last('room').you).toBe('p1');
    expect(b2.last('game').view.me).toBe('p1');
    expect(b2.last('game').view.hand).not.toBeNull();
    expect(b2.last('chatHistory').messages.some((m) => m.text === 'good luck')).toBe(true);
    expect(engine.calls.system).toContainEqual({ type: 'setConnected', player: 'p1', connected: true });
    expect(host.room().players[1].connected).toBe(true);
    // Can act again: it's p0's turn in the fake engine, so p1 gets an engine rejection (not "spectator").
    b2.send({ t: 'action', seq: 9, action: { type: 'rollDice' } });
    expect(b2.last('actionAck')).toEqual({ t: 'actionAck', seq: 9, ok: false, error: 'not now' });
  });

  it('lobby reconnect restores the seat', () => {
    const { others, hub, host } = lobby(2);
    others[0].drop();
    expect(host.room().players[1].connected).toBe(false);
    const again = new FakeClient(hub);
    again.hello(others[0].token);
    expect(again.last('room').you).toBe('p1');
    expect(again.maybeLast('game')).toBeUndefined();
    expect(host.room().players[1].connected).toBe(true);
  });

  it('multiple tabs: last connection wins, old one is closed without marking disconnected', () => {
    const { host, hub, engine } = lobby(2);
    host.send({ t: 'startGame' });
    const before = engine.calls.system.length;
    const tab2 = new FakeClient(hub);
    tab2.hello(host.token);
    expect(host.closed).toMatchObject({ code: 4001 });
    expect(host.last('error').message).toMatch(/another tab/);
    // The replaced socket closing must not flag the player as disconnected.
    expect(engine.calls.system.slice(before)).not.toContainEqual({ type: 'setConnected', player: 'p0', connected: false });
    expect(tab2.room().players[0].connected).toBe(true);
    // Old tab can no longer act.
    host.clear();
    host.send({ t: 'chat', text: 'from old tab' });
    expect(tab2.maybeLast('chat')).toBeUndefined();
    tab2.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    expect(tab2.last('actionAck').ok).toBe(true);
  });

  it('leaving a running game and rejoining by code restores the seat', () => {
    const { host, others, code } = lobby(2);
    host.send({ t: 'startGame' });
    others[0].send({ t: 'leaveRoom' });
    expect(host.room().players[1].connected).toBe(false);
    others[0].send({ t: 'joinRoom', code, name: 'whatever' });
    expect(others[0].last('room').you).toBe('p1');
    expect(others[0].last('game').view.me).toBe('p1');
    expect(host.room().players[1].connected).toBe(true);
  });
});

describe('game loop', () => {
  it('acks actions, sends redacted events then game, never trusts client player ids', () => {
    const { host, others } = lobby(3);
    host.send({ t: 'startGame' });
    for (const c of [host, ...others]) c.clear();
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice', player: 'p2' } as never });
    expect(host.last('actionAck')).toEqual({ t: 'actionAck', seq: 1, ok: true });
    for (const c of others) {
      const ts = c.msgs.map((m) => m.t);
      expect(ts.indexOf('events')).toBeLessThan(ts.lastIndexOf('game'));
      expect(c.last('events').events[0]).toMatchObject({ type: 'diceRolled', player: 'p0' });
    }
    host.send({ t: 'action', seq: 2, action: { type: 'buyDevCard' } });
    expect(host.last('events').events[0]).toMatchObject({ type: 'devCardBought', card: 'victoryPoint' });
    expect(others[0].last('events').events[0]).toMatchObject({ type: 'devCardBought', card: null });
    // deadline is filled (turnTimer 60 by default)
    expect(others[0].last('game').view.deadline).toBeGreaterThan(Date.now());
  });

  it('rejected action only acks the sender', () => {
    const { host, others } = lobby(2);
    host.send({ t: 'startGame' });
    others[0].clear();
    others[0].send({ t: 'action', seq: 5, action: { type: 'endTurn' } });
    expect(others[0].msgs).toEqual([{ t: 'actionAck', seq: 5, ok: false, error: 'not now' }]);
  });

  it('per-connection action rate limit', () => {
    const { host } = lobby(2);
    host.send({ t: 'startGame' });
    for (let i = 0; i < 40; i++) host.send({ t: 'action', seq: i, action: { type: 'buyDevCard' } });
    expect(host.all('actionAck').some((a) => a.error?.match(/slow down/))).toBe(true);
  });

  it('an engine exception does not crash the hub', () => {
    const { host, engine } = lobby(2);
    host.send({ t: 'startGame' });
    engine.applyAction = () => {
      throw new Error('boom');
    };
    host.send({ t: 'action', seq: 1, action: { type: 'rollDice' } });
    expect(host.last('actionAck')).toMatchObject({ ok: false, error: 'Internal error' });
    host.send({ t: 'chat', text: 'still alive' });
    expect(host.last('chat').message.text).toBe('still alive');
  });
});
