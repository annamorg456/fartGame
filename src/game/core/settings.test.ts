import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, KEYS, mouseDelta, parseSettings, withSetting } from './settings.ts';
import { phoneMenu } from './day.ts';

describe('settings', () => {
  it('defaults: Auto timing off, hints on, dressed', () => {
    expect(DEFAULT_SETTINGS.autoBar).toBe(false);
    expect(DEFAULT_SETTINGS.hints).toBe(true);
    expect(DEFAULT_SETTINGS.dress).toBe('dressed');
  });
  it('asks about going bare by default; an old stored copy without the field gets it on', () => {
    expect(DEFAULT_SETTINGS.askBare).toBe(true);
    expect(parseSettings({ dress: 'underwear', autoBar: true }).askBare).toBe(true);
    expect(parseSettings({ askBare: false }).askBare).toBe(false);
    expect(parseSettings({ askBare: 'no' }).askBare).toBe(true);
  });
  it('parses field by field, falling back on bad ones', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    const s = parseSettings({ dress: 'bare', volume: 4, mouse: 'fast', invertY: true, quality: 'ultra' });
    expect(s.dress).toBe('bare');
    expect(s.volume).toBe(1);
    expect(s.mouse).toBe(1);
    expect(s.invertY).toBe(true);
    expect(s.quality).toBe('medium');
  });
  it('changes one setting, clamped', () => {
    expect(withSetting(DEFAULT_SETTINGS, 'mouse', 9).mouse).toBe(3);
    expect(withSetting(DEFAULT_SETTINGS, 'hints', false).hints).toBe(false);
  });
  it('scales and inverts the mouse', () => {
    expect(mouseDelta({ mouse: 2, invertY: false }, 3, 4)).toEqual({ dx: 6, dy: 8 });
    expect(mouseDelta({ mouse: 1, invertY: true }, 3, 4)).toEqual({ dx: 3, dy: -4 });
  });
  it('lists the keys, Esc and P included', () => {
    const keys = KEYS.map(([k]) => k);
    expect(keys).toContain('Esc');
    expect(keys).toContain('P');
  });
});

describe('the phone app', () => {
  it('offers a pick of the day and three more, all different, the same all day', () => {
    const m = phoneMenu(4, 9);
    expect(new Set([m.pick, ...m.more]).size).toBe(4);
    expect(phoneMenu(4, 9)).toEqual(m);
  });
  it('lights the house by the clock by default and keeps a stored look; an old copy held the night: it gets the cycle', () => {
    expect(DEFAULT_SETTINGS.lighting).toBe('cycle');
    expect(parseSettings({}).lighting).toBe('cycle');
    expect(parseSettings({ version: 1, lighting: 'night' }).lighting).toBe('cycle');
    for (const look of ['night', 'evening', 'day', 'cycle'] as const) expect(parseSettings({ version: 2, lighting: look }).lighting).toBe(look);
    expect(parseSettings({ version: 2, lighting: 'dusk' }).lighting).toBe('cycle');
    expect(withSetting(DEFAULT_SETTINGS, 'lighting', 'day').lighting).toBe('day');
  });
});
