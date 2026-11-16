// BARE1 (SPEC §6.6): the smooth-chest shape file and its influences.
import { describe, expect, it } from 'vitest';
import { bareChestInfluences, type BareChestFile, decodeBareChest, parseBareChestFile } from './bareChest.ts';

const FILE: BareChestFile = {
  version: 1,
  vertexCount: 2,
  targets: [{ name: 'bare_chest_smooth', morph: null }, { name: 'bare_chest_smooth.chest_up', morph: 'chest_up' }],
};

describe('bare chest shapes', () => {
  it('decode positions, then per target position and normal deltas', () => {
    const values = Float32Array.from({ length: 6 * 5 }, (_, i) => i);
    const decoded = decodeBareChest(FILE, values.buffer);
    expect([...decoded.positions]).toEqual([0, 1, 2, 3, 4, 5]);
    expect([...decoded.targets[0]!.deltas]).toEqual([6, 7, 8, 9, 10, 11]);
    expect([...decoded.targets[0]!.normals]).toEqual([12, 13, 14, 15, 16, 17]);
    expect([...decoded.targets[1]!.normals]).toEqual([24, 25, 26, 27, 28, 29]);
    expect(decoded.targets[1]!.morph).toBe('chest_up');
    expect(() => decodeBareChest(FILE, new ArrayBuffer(16))).toThrow(/truncated/);
  });

  it('reject unknown files', () => {
    expect(parseBareChestFile(JSON.parse(JSON.stringify(FILE)))).toEqual(FILE);
    expect(() => parseBareChestFile({ version: 2, vertexCount: 1, targets: [] })).toThrow();
    expect(() => parseBareChestFile({ version: 1, vertexCount: 1, targets: [{ name: 3, morph: null }] })).toThrow();
  });

  it('are off unless bare; on, the base shape is 1 and each corrective follows its morph (linear bake)', () => {
    const body = { chest_up: 0.4, chest_down: 0 };
    expect(bareChestInfluences(FILE.targets, false, body)).toEqual({ bare_chest_smooth: 0, 'bare_chest_smooth.chest_up': 0 });
    expect(bareChestInfluences(FILE.targets, true, body)).toEqual({ bare_chest_smooth: 1, 'bare_chest_smooth.chest_up': 0.4 });
    expect(bareChestInfluences(FILE.targets, true, {})).toEqual({ bare_chest_smooth: 1, 'bare_chest_smooth.chest_up': 0 });
  });
});
