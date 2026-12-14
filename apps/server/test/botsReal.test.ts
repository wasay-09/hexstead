// 1 human + 3 bots against the REAL engine, in-process, with shrunk timings.
import { afterEach, describe, expect, it } from 'vitest';
import { adaptEngine, type Engine } from '../src/engine';
import { Hub } from '../src/hub';
import type { Timing } from '../src/timing';
import type { Action, GameSettings, GameState, PlayerId } from '../src/types';
import { FakeClient } from './helpers';

const hubs: Hub[] = [];
afterEach(() => {
  for (const h of hubs) h.close();
  hubs.length = 0;
});

async function table(settings: Partial<GameSettings>, timing: Partial<Timing>) {
  const engine = adaptEngine((await import('@hexstead/engine')) as Record<string, unknown>);
  const rejected: { player: PlayerId; action: Action; error?: string }[] = [];
  const counting: Engine = {
    ...engine,
    applyAction(s: GameState, p: PlayerId, a: Action) {
      const r = engine.applyAction(s, p, a);
      if (!r.ok && p !== 'p0') rejected.push({ player: p, action: a, error: r.error });
      return r;
    },
  };
  const hub = new Hub({
    engine: counting,
    timing: { botThinkMs: [1, 3], botQuickMs: [1, 2], botReplyMs: [2, 4], botOfferMs: 20, ...timing },
  });
  hubs.push(hub);
  const human = new FakeClient(hub);
  human.hello(null, 'Ada');
  human.send({ t: 'createRoom', name: 'Ada', settings: { ...settings, maxPlayers: 4 } });
  const code = human.room().code;
  for (const level of ['easy', 'medium', 'hard'] as const) human.send({ t: 'addBot', level });
  expect(human.room().players.map((p) => p.bot ?? 'human')).toEqual(['human', 'easy', 'medium', 'hard']);
  human.send({ t: 'startGame' });
  const room = hub.rooms.get(code)!;
  return { hub, human, room, rejected };
}

async function until(cond: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end && !cond()) await new Promise((r) => setTimeout(r, 10));
}

describe('bots on the real engine', () => {
  it('classic: 1 human (auto-played by the turn timer) + easy/medium/hard bots plays to the end', async () => {
    const { room, human, rejected } = await table({ turnTimer: 15, victoryPoints: 8 }, { secondMs: 1, minSubMs: 10 });
    await until(() => room.status === 'finished', 25_000);
    expect(rejected).toEqual([]);
    expect(room.status).toBe('finished');
    const g = room.game!;
    expect(g.winner).toBeTruthy();
    // Bots did real things: built beyond setup.
    const built = human.all('events').flatMap((m) => m.events).filter((e) => e.type === 'built' && !e.free && e.player !== 'p0');
    expect(built.length).toBeGreaterThan(3);
    // Bot game views report them connected.
    expect(human.last('game').view.players.every((p) => p.connected)).toBe(true);
  }, 30_000);

  it('rush: bots build continuously, vote and the dice keep rolling', async () => {
    const { room, rejected } = await table(
      { mode: 'rush', rushDiceInterval: 5, victoryPoints: 6 },
      { secondMs: 4, rushSetupMs: 10, rushDiscardMs: 10, rushRobberMs: 10, tradeExpiryMs: 40 },
    );
    await until(() => room.status === 'finished' || (room.game?.rush?.rolls ?? 0) >= 40, 25_000);
    expect(rejected).toEqual([]);
    expect(room.game!.rush!.rolls).toBeGreaterThan(5);
  }, 30_000);
});
