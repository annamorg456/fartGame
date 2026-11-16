// Light tracks (SPEC §35, LGT1): the keyable params of light entities — intensity, Kelvin (or the RGB color, packed as
// 0xRRGGBB and interpolated per channel), on/off as step keys. Their transform uses the generic transform row. The
// rows themselves are built by rows.ts like every param row (one row per param the light has).
import type { Entity } from '../../../document/types.ts';
import { hexToPacked, packedToHex } from '../../../rooms/lighting/lightEntity.ts';
import type { TimelineParam } from '../params.ts';

type Light = Extract<Entity, { kind: 'light' }>;

const lightParam = (id: string, label: string, unit: TimelineParam['unit'], interp: TimelineParam['interp'],
  get: (e: Light) => number | null, set: (e: Light, v: number) => void): TimelineParam => ({
  id, label, entity: 'light', unit, interp,
  get: (e) => (e.kind === 'light' ? get(e) : null),
  set: (e, v) => {
    if (e.kind === 'light') set(e, v);
  },
});

export const LIGHT_PARAMS: readonly TimelineParam[] = [
  lightParam('light.on', 'On / off', '', 'step', (e) => (e.on ? 1 : 0), (e, v) => { e.on = v >= 0.5; }),
  lightParam('light.intensity', 'Intensity', '', 'linear', (e) => e.intensity, (e, v) => { e.intensity = Math.max(0, v); }),
  lightParam('light.kelvin', 'Color temperature', 'K', 'linear',
    (e) => (e.color.mode === 'kelvin' ? e.color.kelvin : null),
    (e, v) => { if (e.color.mode === 'kelvin') e.color.kelvin = Math.round(v); }),
  lightParam('light.color', 'Color', '', 'rgb',
    (e) => (e.color.mode === 'rgb' ? hexToPacked(e.color.hex) : null),
    (e, v) => { if (e.color.mode === 'rgb') e.color.hex = packedToHex(v); }),
];
