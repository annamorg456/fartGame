// The effect presets (SPEC §22.3): each is a saved EmitterParams + mode; every value stays editable afterwards.
import type { EmissionMode, EmitterParams, PaletteId } from './params.ts';
import { WISP_MODE, WISP_PARAMS } from './presets/lingeringWisp.ts';

export const PRESET_IDS = ['fart-puff', 'big-cloud', 'silent-deadly', 'trail', 'stink-lines', 'room-fog', 'spray-jet', 'fresh-mist', 'wind', 'lingering-wisp'] as const;
export type ParticlePresetId = (typeof PRESET_IDS)[number];

export interface ParticlePreset {
  id: ParticlePresetId;
  label: string;
  description: string;
  params: EmitterParams;
  mode: EmissionMode;
  /** Character effects come from the hips; room fog is placed in the room; P4 sprays come from a prank prop's nozzle. */
  target: 'character' | 'room' | 'prop';
}

const BASE: EmitterParams = {
  effect: 'puffs', palette: 'green', direction: [0, 0.25, -1], count: 60, lifetimeMin: 1, lifetimeMax: 1.4,
  sizeStart: 0.06, sizeEnd: 0.3, sizeJitter: 0.4, opacity: 0.55, fadeIn: 0.08, fadeOut: 0.6, speed: 0.6,
  speedJitter: 0.5, cone: 30, spread: 0.03, gravity: -0.15, drag: 2.5, turbulence: 0.06, turbulenceFreq: 1.5,
  spin: 0.6, fogDensity: 0,
};

export const PARTICLE_PRESETS: readonly ParticlePreset[] = [
  {
    id: 'fart-puff', label: 'Fart puff', target: 'character',
    description: 'Burst of 60, about 1.2 s, small, a slight backward push, light turbulence',
    params: { ...BASE }, mode: { type: 'burst' },
  },
  {
    id: 'big-cloud', label: 'Big fart cloud', target: 'character',
    description: 'Burst of 400, 4–6 s, expanding, slow rise, heavy turbulence',
    params: {
      ...BASE, count: 400, lifetimeMin: 4, lifetimeMax: 6, sizeStart: 0.15, sizeEnd: 1.1, sizeJitter: 0.5, opacity: 0.32,
      fadeIn: 0.1, fadeOut: 0.5, speed: 0.9, speedJitter: 0.6, cone: 70, spread: 0.08, gravity: -0.06, drag: 1.2,
      turbulence: 0.35, turbulenceFreq: 0.8, spin: 0.3, direction: [0, 0.3, -1],
    },
    mode: { type: 'burst' },
  },
  {
    id: 'silent-deadly', label: 'Silent but deadly', target: 'character',
    // Follow-up #47 (asked for in chat): a small, dense haze that stays close to her and lingers, not a big cloud.
    description: '75 over 3 s; starts almost invisible, stays small and low by the hips, lingers 10–12 s',
    params: {
      ...BASE, count: 75, lifetimeMin: 10, lifetimeMax: 12, sizeStart: 0.12, sizeEnd: 0.55, sizeJitter: 0.4, opacity: 0.26,
      fadeIn: 0.6, fadeOut: 0.35, speed: 0.12, speedJitter: 0.5, cone: 60, spread: 0.06, gravity: -0.005, drag: 1.2,
      turbulence: 0.12, turbulenceFreq: 0.5, spin: 0.12, direction: [0, 0.1, -1],
    },
    mode: { type: 'continuous', rate: 25, duration: 3 },
  },
  {
    id: 'trail', label: 'Fart trail', target: 'character',
    description: 'Continuous 25 per second while active, follows the hips',
    params: {
      ...BASE, count: 100, lifetimeMin: 1.5, lifetimeMax: 2.2, sizeStart: 0.08, sizeEnd: 0.45, opacity: 0.4, fadeIn: 0.1,
      fadeOut: 0.6, speed: 0.2, cone: 40, spread: 0.04, gravity: -0.08, drag: 2, turbulence: 0.08, turbulenceFreq: 1.2,
      spin: 0.4, direction: [0, 0.2, -1],
    },
    mode: { type: 'continuous', rate: 25, duration: 4 },
  },
  {
    id: 'stink-lines', label: 'Stink lines', target: 'character',
    description: '3–6 wavy lines rising and wobbling',
    params: {
      ...BASE, effect: 'stinkLines', count: 4, lifetimeMin: 1.6, lifetimeMax: 2, sizeStart: 0.025, sizeEnd: 0.45,
      opacity: 0.85, fadeIn: 0.2, fadeOut: 0.4, speed: 0.35, spread: 0.18, turbulence: 0.04, turbulenceFreq: 2.5,
      direction: [0, 1, 0], cone: 0, gravity: 0, drag: 0, spin: 0,
    },
    mode: { type: 'continuous', rate: 1, duration: 5 },
  },
  {
    id: 'room-fog', label: 'Room fog', target: 'room',
    description: 'Tints the whole room: animated scene fog plus about 12 huge slow puffs',
    params: {
      ...BASE, effect: 'fog', count: 12, lifetimeMin: 18, lifetimeMax: 20, sizeStart: 2.5, sizeEnd: 4, sizeJitter: 0.3,
      opacity: 0.2, fadeIn: 0.25, fadeOut: 0.3, speed: 0.15, speedJitter: 0.5, cone: 180, spread: 2.5, gravity: -0.003,
      drag: 0.25, turbulence: 0.3, turbulenceFreq: 0.15, spin: 0.05, fogDensity: 0.06, direction: [0, 0, 1],
    },
    mode: { type: 'burst' },
  },
  {
    id: 'spray-jet', label: 'Spray jet', target: 'prop',
    description: 'P4 fart spray can: a narrow continuous jet from the nozzle that spreads into a cloud',
    params: {
      ...BASE, count: 200, lifetimeMin: 1.6, lifetimeMax: 2.6, sizeStart: 0.03, sizeEnd: 0.5, sizeJitter: 0.5, opacity: 0.4,
      fadeIn: 0.05, fadeOut: 0.5, speed: 2.2, speedJitter: 0.3, cone: 9, spread: 0.008, gravity: -0.05, drag: 2.8,
      turbulence: 0.12, turbulenceFreq: 1.1, spin: 0.5, direction: [0, 0, 1],
    },
    mode: { type: 'continuous', rate: 70, duration: 2 },
  },
  {
    id: 'fresh-mist', label: 'Fresh mist', target: 'prop',
    description: 'P4 air freshener: a white-blue mist that pushes other clouds away (repulsor)',
    params: {
      ...BASE, palette: 'fresh', count: 200, lifetimeMin: 2, lifetimeMax: 3, sizeStart: 0.04, sizeEnd: 0.6, sizeJitter: 0.4,
      opacity: 0.35, fadeIn: 0.05, fadeOut: 0.5, speed: 1.8, speedJitter: 0.35, cone: 14, spread: 0.01, gravity: -0.02,
      drag: 2.2, turbulence: 0.1, turbulenceFreq: 0.9, spin: 0.4, direction: [0, 0, 1],
    },
    mode: { type: 'continuous', rate: 80, duration: 2.5 },
  },
  {
    id: 'wind', label: 'Wind', target: 'room',
    description: 'HAIR1: a scene wind for an open window, a fan or the beach; sways hair along its axis (no particles)',
    params: {
      ...BASE, effect: 'wind', count: 1, lifetimeMin: 1, lifetimeMax: 1, opacity: 0, speed: 1, speedJitter: 0, cone: 0,
      spread: 0, gravity: 0, drag: 0, turbulence: 0.4, turbulenceFreq: 0.35, spin: 0, direction: [1, 0, 0],
    },
    mode: { type: 'burst' },
  },
  {
    id: 'lingering-wisp', label: 'Lingering wisp', target: 'character',
    description: 'P5: a thin thread of smoke rising from between the glutes for about 5 s, curling; stays on the hips',
    params: { ...WISP_PARAMS }, mode: { ...WISP_MODE },
  },
];

export const DEFAULT_PRESET_ID: ParticlePresetId = 'fart-puff';

export function isParticlePresetId(value: string): value is ParticlePresetId {
  return (PRESET_IDS as readonly string[]).includes(value);
}

export function particlePreset(id: string): ParticlePreset {
  return PARTICLE_PRESETS.find((p) => p.id === id) ?? (PARTICLE_PRESETS[0] as ParticlePreset);
}

/** A fresh copy of a preset's params (with a palette) and mode. */
export function presetValues(id: string, palette?: PaletteId): { params: EmitterParams; mode: EmissionMode } {
  const preset = particlePreset(id);
  const params = structuredClone(preset.params);
  if (palette) params.palette = palette;
  return { params, mode: structuredClone(preset.mode) };
}

/** Pelvis offset of character effects (SPEC §22.2): 12 cm behind, 5 cm down (character space; it faces +Z). */
export const PELVIS_OFFSET: readonly [number, number, number] = [0, -0.05, -0.12];
export const PELVIS_BONE = 'pelvis';
