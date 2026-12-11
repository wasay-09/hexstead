import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODE_ALPHABET } from '../src/util';
import { FakeClient, lobby, setup } from './helpers';

afterEach(() => {
  vi.useRealTimers();
});

describe('sessions', () => {
  it('hello issues a token and reuses it', () => {
    const { client, hub } = setup();
    const a = client('A');
    const w = a.last('welcome');
    expect(w.token).toMatch(/^[\w-]{20,}$/);
    a.drop();
    const b = new FakeClient(hub);
    b.hello(w.token);
    expect(b.last('welcome').token).toBe(w.token);
    expect(b.last('welcome').clientId).toBe(w.clientId);
  });

  it('unknown token gets a fresh session', () => {
    const { client } = setup();
    const a = client();
    a.hello('not-a-real-token');
    expect(a.last('welcome').token).not.toBe('not-a-real-token');
  });

  it('requires hello before other messages and survives garbage', () => {
    const { hub } = setup();
    const c = new FakeClient(hub);
    c.send({ t: 'listRooms' });
    expect(c.last('error').message).toMatch(/hello/);
    c.raw('not json');
    c.raw('null');
    c.raw('[]');
    c.raw('{"t":42}');
    c.raw('{"t":"nope"}');
    c.raw(JSON.stringify({ t: 'hello', token: { evil: true } }));
    expect(c.all('error').length).toBe(7);
    c.hello();
    c.send({ t: 'createRoom', name: 'X', settings: { maxPlayers: 'lots' } });
    expect(c.last('error').message).toMatch(/maxPlayers/);
    c.send({ t: 'createRoom', name: 'X', settings: { __proto__: 1, bogus: 1 } });
    expect(c.last('error').message).toMatch(/unknown setting/);
    c.send({ t: 'action', seq: 1, action: { type: 'discard', resources: { gold: 3 } } });
    expect(c.last('actionAck')).toMatchObject({ seq: 1, ok: false });
    c.raw('x'.repeat(20000));
    expect(c.last('error').message).toMatch(/large|JSON/);
  });
});

describe('room lifecycle', () => {
  it('creates a room with a 5-char unambiguous code; creator is host p0', () => {
    const { client } = setup();
    const a = client('Alice');
    a.send({ t: 'createRoom', name: 'Alice' });
    const { room, you } = a.last('room');
    expect(room.code).toHaveLength(5);
    for (const ch of room.code) expect(CODE_ALPHABET).toContain(ch);
    expect(room.code).not.toMatch(/[0O1I]/);
    expect(you).toBe('p0');
    expect(room.hostId).toBe('p0');
    expect(room.players[0]).toMatchObject({ id: 'p0', name: 'Alice', isHost: true, color: 'red', connected: true });
    expect(room.status).toBe('lobby');
    expect(room.settings.mode).toBe('classic');
    expect(a.last('chatHistory').messages.map((m) => m.text)).toContain('Alice joined');
  });

  it('create room in rush mode uses rush defaults and validates', () => {
    const { client } = setup();
    const a = client();
    a.send({ t: 'createRoom', name: 'A', settings: { mode: 'rush' } });
    expect(a.room().settings).toMatchObject({ mode: 'rush', discardLimit: 9 });
    const b = client();
    b.send({ t: 'createRoom', name: 'B', settings: { mode: 'rush', map: 'extended' } });
    expect(b.last('error').message).toMatch(/Rush/);
    expect(b.maybeLast('room')).toBeUndefined();
  });

  it('join: unique names, auto colors, broadcast to everyone', () => {
    const { client } = setup();
    const a = client();
    a.send({ t: 'createRoom', name: 'Sam' });
    const code = a.room().code;
    const b = client();
    b.send({ t: 'joinRoom', code: code.toLowerCase(), name: 'Sam' });
    const c = client();
    c.send({ t: 'joinRoom', code, name: '  sam  ' });
    const room = a.room();
    expect(room.players.map((p) => p.name)).toEqual(['Sam', 'Sam 2', 'sam 3']);
    expect(room.players.map((p) => p.color)).toEqual(['red', 'blue', 'orange']);
    expect(room.players.map((p) => p.id)).toEqual(['p0', 'p1', 'p2']);
    expect(b.last('room').you).toBe('p1');
    expect(c.room().players).toHaveLength(3);
  });

  it('rejects joining a full room or unknown code', () => {
    const { client } = setup();
    const a = client();
    a.send({ t: 'createRoom', name: 'A', settings: { maxPlayers: 2 } });
    const code = a.room().code;
    client().send({ t: 'joinRoom', code, name: 'B' });
    const c = client();
    c.send({ t: 'joinRoom', code, name: 'C' });
    expect(c.last('error').message).toMatch(/full/);
    c.send({ t: 'joinRoom', code: 'ZZZZZ', name: 'C' });
    expect(c.last('error').message).toMatch(/not found/);
  });

  it('setColor must be unique; setReady broadcasts', () => {
    const { host, others } = lobby(2);
    const [b] = others;
    b.send({ t: 'setColor', color: 'red' });
    expect(b.last('error').message).toMatch(/taken/);
    b.send({ t: 'setColor', color: 'green' });
    expect(host.room().players[1].color).toBe('green');
    b.send({ t: 'setReady', ready: false });
    expect(host.room().players[1].ready).toBe(false);
    b.send({ t: 'setColor', color: 'pink' });
    expect(b.last('error').message).toMatch(/color/);
  });

  it('kick: host only, kicked player gets leftRoom', () => {
    const { host, others } = lobby(3);
    const [b, c] = others;
    b.send({ t: 'kick', player: 'p2' });
    expect(b.last('error').message).toMatch(/host/);
    host.send({ t: 'kick', player: 'p2' });
    expect(c.last('leftRoom')).toBeTruthy();
    expect(host.room().players.map((p) => p.id)).toEqual(['p0', 'p1']);
    c.send({ t: 'setReady', ready: true });
    expect(c.last('error').message).toMatch(/Not in a room/);
  });

  it('start: host only, needs 2+ players, all non-host ready', () => {
    const env = setup();
    const a = env.client();
    a.send({ t: 'createRoom', name: 'A' });
    a.send({ t: 'startGame' });
    expect(a.last('error').message).toMatch(/at least 2/);
    const b = env.client();
    b.send({ t: 'joinRoom', code: a.room().code, name: 'B' });
    a.send({ t: 'startGame' });
    expect(a.last('error').message).toMatch(/ready/);
    b.send({ t: 'startGame' });
    expect(b.last('error').message).toMatch(/host/);
    b.send({ t: 'setReady', ready: true });
    a.send({ t: 'startGame' });
    expect(a.room().status).toBe('playing');
    expect(a.last('game').view.me).toBe('p0');
    expect(b.last('game').view.me).toBe('p1');
    // lobby actions are rejected during the game
    a.send({ t: 'updateSettings', settings: { victoryPoints: 12 } });
    expect(a.last('error').message).toMatch(/lobby/);
    const c = env.client();
    c.send({ t: 'joinRoom', code: a.room().code, name: 'C' });
    expect(c.last('error').message).toMatch(/progress/);
  });

  it('host leaving in lobby passes host; empty room deleted after idle', () => {
    vi.useFakeTimers();
    const { host, others, hub, code } = lobby(3);
    host.send({ t: 'leaveRoom' });
    expect(host.last('leftRoom')).toBeTruthy();
    const room = others[0].room();
    expect(room.hostId).toBe('p1');
    expect(room.players.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(room.players[0].isHost).toBe(true);
    for (const o of others) o.send({ t: 'leaveRoom' });
    expect(hub.rooms.has(code)).toBe(true);
    vi.advanceTimersByTime(10 * 60_000 + 1);
    expect(hub.rooms.has(code)).toBe(false);
  });

  it('disconnected room is kept while someone reconnects within 10 minutes', () => {
    vi.useFakeTimers();
    const { host, hub, code } = lobby(1);
    host.drop();
    vi.advanceTimersByTime(9 * 60_000);
    const back = new FakeClient(hub);
    back.hello(host.token);
    vi.advanceTimersByTime(5 * 60_000);
    expect(hub.rooms.has(code)).toBe(true);
    expect(back.room().players[0].connected).toBe(true);
  });

  it('updateSettings: host only, re-validated, maxPlayers cannot drop below player count', () => {
    const { host, others } = lobby(3);
    others[0].send({ t: 'updateSettings', settings: { victoryPoints: 12 } });
    expect(others[0].last('error').message).toMatch(/host/);
    host.send({ t: 'updateSettings', settings: { victoryPoints: 12, privateRoom: false } });
    expect(others[0].room().settings).toMatchObject({ victoryPoints: 12, privateRoom: false });
    expect(others[0].room().players[1].ready).toBe(false); // un-readied on change
    host.send({ t: 'updateSettings', settings: { victoryPoints: 99 } });
    expect(host.last('error').message).toMatch(/victoryPoints/);
    host.send({ t: 'updateSettings', settings: { maxPlayers: 2 } });
    expect(host.last('error').message).toMatch(/already 3 players/);
    expect(host.room().settings.maxPlayers).toBe(4);
    host.send({ t: 'updateSettings', settings: { mode: 'rush' } });
    expect(host.room().settings).toMatchObject({ mode: 'rush', discardLimit: 9, privateRoom: false });
  });

  it('listRooms shows public lobby rooms only', () => {
    const env = lobby(2);
    const pub = env.client();
    pub.send({ t: 'createRoom', name: 'Pub', settings: { privateRoom: false } });
    const watcher = env.client();
    watcher.send({ t: 'listRooms' });
    const rooms = watcher.last('rooms').rooms;
    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toMatchObject({ hostName: 'Pub', players: 1, maxPlayers: 4, settings: { mode: 'classic' } });
  });

  it('spectators get room and game with viewer=null', () => {
    const { host, client, code } = lobby(2);
    host.send({ t: 'startGame' });
    const s = client('Spec');
    s.send({ t: 'spectate', code });
    expect(s.last('room').you).toBeNull();
    expect(s.room().spectators).toBe(1);
    expect(s.last('game').view.me).toBeNull();
    expect(s.last('game').view.hand).toBeNull();
    s.send({ t: 'action', seq: 3, action: { type: 'rollDice' } });
    expect(s.last('actionAck')).toMatchObject({ seq: 3, ok: false });
  });

  it('rematch: host after game over → lobby with same players, ready reset', () => {
    const { host, others, players } = lobby(3);
    host.send({ t: 'startGame' });
    host.send({ t: 'rematch' });
    expect(host.last('error').message).toMatch(/not over/);
    // A player leaves mid-game; their seat stays in the game.
    others[1].send({ t: 'leaveRoom' });
    expect(host.room().players).toHaveLength(3);
    expect(host.room().players[2].connected).toBe(false);
    host.send({ t: 'action', seq: 1, action: { type: 'placeCity', vertex: 0 } }); // fake engine: instant win
    expect(host.room().status).toBe('finished');
    others[0].send({ t: 'rematch' });
    expect(others[0].last('error').message).toMatch(/host/);
    host.send({ t: 'rematch' });
    const room = host.room();
    expect(room.status).toBe('lobby');
    expect(room.players.map((p) => p.id)).toEqual(['p0', 'p1']);
    expect(room.players.every((p) => !p.ready)).toBe(true);
    expect(players.length).toBe(3);
  });

  it('host leaving mid-game passes host to a connected player', () => {
    const { host, others } = lobby(3);
    host.send({ t: 'startGame' });
    host.send({ t: 'leaveRoom' });
    expect(others[0].room().hostId).toBe('p1');
  });
});

describe('chat', () => {
  it('trims, caps at 300, rate limits, keeps 100', () => {
    vi.useFakeTimers();
    const { host, others } = lobby(2);
    host.send({ t: 'chat', text: '   hi   ' });
    expect(others[0].last('chat').message).toMatchObject({ from: 'p0', name: 'Host', text: 'hi' });
    host.send({ t: 'chat', text: 'x'.repeat(500) });
    expect(others[0].last('chat').message.text).toHaveLength(300);
    host.send({ t: 'chat', text: '    ' });
    expect(host.last('error').message).toMatch(/Empty/);
    for (let i = 0; i < 5; i++) host.send({ t: 'chat', text: `m${i}` });
    expect(host.last('error').message).toMatch(/too fast/);
    for (let i = 0; i < 120; i++) {
      vi.advanceTimersByTime(1100);
      others[0].send({ t: 'chat', text: `n${i}` });
    }
    others[0].drop();
    const again = new FakeClient(host.hub);
    again.hello(others[0].token);
    const hist = again.last('chatHistory').messages;
    expect(hist).toHaveLength(100);
    expect(hist[hist.length - 1].text).toBe('n119');
  });
});
