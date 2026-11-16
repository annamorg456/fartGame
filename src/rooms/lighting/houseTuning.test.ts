/// <reference types="node" />
// HOUSE4 (SPEC §47.11): per-room tuning of the house presets (lamp on/off and level, window fill level per room).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type AssetEntry, manifestSchema } from '../../assets/manifest.ts';
import type { LightEntity, PropEntity } from '../../document/types.ts';
import { roomCells } from '../cells.ts';
import { createRoomProps } from '../layout.ts';
import { cellTuning, PRESET_IDS, parsePreset } from './preset.ts';
import { planPresetLights, presetLampDefaults } from './presetsToEntities.ts';

const ASSETS = join(process.cwd(), 'public', 'assets');
const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(ASSETS, 'manifest.json'), 'utf8')));
const byId = new Map(manifest.assets.map((a) => [a.id, a]));
const house = byId.get('room.house') as AssetEntry;
const living = byId.get('room.living') as AssetEntry;

function preset(room: AssetEntry, id: string) {
  const rel = room.files[`lighting.${id}`];
  if (!rel) throw new Error(`${room.id} has no ${id} preset`);
  return parsePreset(JSON.parse(readFileSync(join(ASSETS, rel), 'utf8')));
}

function plan(presetId: string) {
  let n = 0;
  const { props } = createRoomProps(house, (id) => byId.get(id), () => `p${n++}`);
  const entities = Object.fromEntries(props.map((p) => [p.id, p]));
  return {
    props,
    plan: planPresetLights({
      entities, order: props.map((p) => p.id), preset: preset(house, presetId), room: house.room!, lampOf: (id) => byId.get(id)?.light,
      newId: () => `l${n++}`,
    }),
  };
}

const lampOfCell = (props: PropEntity[], lights: LightEntity[], cellId: string): LightEntity[] =>
  lights.filter((l) => l.practical && props.find((p) => p.id === l.practical?.propId)?.cellId === cellId);

describe('house preset tuning per room (HOUSE4)', () => {
  it('every house preset tunes only rooms of the house; single rooms have no tuning', () => {
    const ids = new Set(roomCells(house.room!).map((c) => c.id));
    for (const id of PRESET_IDS) {
      for (const cell of Object.keys(preset(house, id).cells ?? {})) expect(ids.has(cell), `${id} ${cell}`).toBe(true);
      expect(preset(living, id).cells, id).toBeUndefined();
    }
  });

  it('presetLampDefaults applies the room: the bathroom light on by day at a low level, the rest off', () => {
    const day = preset(house, 'day');
    expect(presetLampDefaults(day, 'bathroom')).toEqual({ on: true, scale: 0.5 });
    expect(presetLampDefaults(day, 'living')).toEqual({ on: false, scale: 1 });
    expect(presetLampDefaults(day, null)).toEqual({ on: false, scale: 1 });
    const night = preset(house, 'night');
    expect(presetLampDefaults(night, 'kitchen').scale).toBeCloseTo(night.lampScale * 1.3);
    expect(presetLampDefaults(night, 'corridor').scale).toBeLessThan(night.lampScale);
    expect(cellTuning(night, 'nowhere')).toEqual({});
  });

  it('the plan switches and levels each room\'s lamps and window fills', () => {
    const { props, plan: day } = plan('day');
    const bath = lampOfCell(props, day.add, 'bathroom');
    expect(bath.length).toBeGreaterThan(0);
    expect(bath.every((l) => l.on)).toBe(true);
    expect(lampOfCell(props, day.add, 'living').every((l) => !l.on)).toBe(true);
    const fills = day.add.filter((l) => l.presetSlot === 'window');
    const base = preset(house, 'day').windowFill!.intensity;
    // Window order follows the manifest: entrance, corridor, living ×2, kitchen ×2, bathroom, game room ×2, bedroom.
    expect(fills).toHaveLength(10);
    expect(fills[1]!.intensity).toBeCloseTo(base * 1.6);
    expect(fills[2]!.intensity).toBeCloseTo(base);
    const { props: nightProps, plan: night } = plan('night');
    const kitchen = lampOfCell(nightProps, night.add, 'kitchen')[0]!;
    const bedroom = lampOfCell(nightProps, night.add, 'bedroom').find((l) => nightProps.find((p) => p.id === l.practical?.propId)?.assetId === 'furniture.ceiling_light')!;
    expect(kitchen.intensity).toBeCloseTo(bedroom.intensity * 1.3, 0);
  });
});
