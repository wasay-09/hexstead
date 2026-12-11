import { describe, expect, it } from 'vitest';
import { defaultSettings, validateSettings } from '../src/index';

describe('settings', () => {
  it('defaults', () => {
    expect(defaultSettings()).toEqual({
      mode: 'classic',
      map: 'base',
      maxPlayers: 4,
      victoryPoints: 10,
      discardLimit: 7,
      dice: 'balanced',
      friendlyRobber: true,
      turnTimer: 60,
      rushDiceInterval: 5,
      hideBankCards: false,
      privateRoom: true,
    });
    expect(defaultSettings('rush')).toMatchObject({ mode: 'rush', map: 'base', maxPlayers: 4, discardLimit: 9 });
  });

  it('clamps numbers and snaps option lists', () => {
    const d = defaultSettings();
    expect(validateSettings({ victoryPoints: 1 }, d).victoryPoints).toBe(3);
    expect(validateSettings({ victoryPoints: 99 }, d).victoryPoints).toBe(20);
    expect(validateSettings({ victoryPoints: 12.4 }, d).victoryPoints).toBe(12);
    expect(validateSettings({ discardLimit: 2 }, d).discardLimit).toBe(5);
    expect(validateSettings({ discardLimit: 50 }, d).discardLimit).toBe(20);
    expect(validateSettings({ turnTimer: 45 }, d).turnTimer).toBe(30);
    expect(validateSettings({ turnTimer: 0 }, d).turnTimer).toBe(0);
    expect(validateSettings({ turnTimer: 5 }, d).turnTimer).toBe(15);
    expect(validateSettings({ turnTimer: 1000 }, d).turnTimer).toBe(120);
    expect(validateSettings({ rushDiceInterval: 9 }, d).rushDiceInterval).toBe(8);
    expect(validateSettings({ rushDiceInterval: 100 }, d).rushDiceInterval).toBe(20);
  });

  it('map / player-count / mode repairs', () => {
    const d = defaultSettings();
    expect(validateSettings({ maxPlayers: 6 }, d).maxPlayers).toBe(4);
    expect(validateSettings({ maxPlayers: 1 }, d).maxPlayers).toBe(2);
    expect(validateSettings({ map: 'extended' }, d)).toMatchObject({ map: 'extended', maxPlayers: 6 });
    expect(validateSettings({ map: 'extended', maxPlayers: 3 }, d).maxPlayers).toBe(5);
    expect(validateSettings({ map: 'extended', maxPlayers: 5 }, d).maxPlayers).toBe(5);
    const ext = validateSettings({ map: 'extended' }, d);
    expect(validateSettings({ mode: 'rush' }, ext)).toMatchObject({ mode: 'rush', map: 'base', maxPlayers: 4, discardLimit: 9 });
    expect(validateSettings({ mode: 'rush', map: 'extended' }, d).map).toBe('base');
    expect(validateSettings({ mode: 'rush', discardLimit: 12 }, d).discardLimit).toBe(12);
    expect(validateSettings({ mode: 'classic' }, defaultSettings('rush')).discardLimit).toBe(7);
  });

  it('ignores ill-typed input and keeps current values', () => {
    const cur = { ...defaultSettings(), victoryPoints: 12, dice: 'random' as const, friendlyRobber: false };
    const bad = { victoryPoints: 'x', dice: 'loaded', friendlyRobber: 'yes', mode: 'blitz', hideBankCards: 1 } as never;
    expect(validateSettings(bad, cur)).toEqual(cur);
    expect(validateSettings({}, cur)).toEqual(cur);
    expect(validateSettings({ hideBankCards: true, privateRoom: false }, cur)).toMatchObject({ hideBankCards: true, privateRoom: false });
  });
});
