// Starter sounds and groups (SPEC §24.2, SND1): a few built-in variations of the six fart presets (read-only "my
// sounds" with fixed seeds) so the starter groups (Short pops, Long and loud, Wet, Squeaky, Silent, Cushion, All farts)
// give a varied mix from the first press. They resolve like my sounds and are copied into a project when used.
// SND2 (§24.4): the starter groups are re-based on real recordings (the `fart2.*` presets pick a recording of their
// category by the event's seed, so one preset already varies); the cartoon versions live on in "Cartoon farts".
import type { MySound, SoundGroup } from './groups.ts';
import { DEFAULT_SYNTH_PARAMS, type SynthParams } from './synth.ts';

const P = (over: Partial<SynthParams>): SynthParams => ({ ...DEFAULT_SYNTH_PARAMS, ...over });

const synth = (id: string, name: string, seed: number, params: SynthParams, chain?: Array<{ params: SynthParams; gap: number }>): MySound => ({
  id: `starter.${id}`, name, source: chain ? { type: 'synth', preset: 'fart.short', params, seed, chain } : { type: 'synth', preset: 'fart.short', params, seed },
});

export const STARTER_SOUNDS: readonly MySound[] = [
  synth('pop-tiny', 'Tiny pop', 11, P({ length: 0.18, pitch: 0.62, wetness: 0.1, rumble: 0.1, volume: 0.9, sputter: 0.2, attack: 0 })),
  synth('pop-low', 'Low pop', 12, P({ length: 0.34, pitch: 0.18, wetness: 0.15, rumble: 0.5, volume: 0.95, sputter: 0.3 })),
  synth('pop-double', 'Double pop', 13, P({ length: 0.16, pitch: 0.5, rumble: 0.2, volume: 0.9, sputter: 0.25 }),
    [{ params: P({ length: 0.22, pitch: 0.42, rumble: 0.25, volume: 0.95, sputter: 0.3 }), gap: 0.12 }]),
  synth('long-loud', 'Long and loud', 14, P({ length: 3.2, pitch: 0.3, wetness: 0.3, rumble: 0.7, volume: 1, sputter: 0.65 })),
  synth('trumpet', 'Trumpet', 15, P({ length: 2.2, pitch: 0.55, wetness: 0.05, rumble: 0.2, volume: 0.95, sputter: 0.3, bendStart: 3, bendEnd: -5, wobbleDepth: 0.4 })),
  synth('wet-splat', 'Wet splat', 16, P({ length: 0.9, pitch: 0.35, wetness: 0.95, rumble: 0.35, volume: 0.95, sputter: 0.75 })),
  synth('wet-long', 'Long and wet', 17, P({ length: 1.8, pitch: 0.3, wetness: 0.8, rumble: 0.4, volume: 0.9, sputter: 0.6 })),
  synth('squeak-rise', 'Rising squeak', 18, P({ length: 1, pitch: 0.85, wetness: 0, squeak: 1, rumble: 0, volume: 0.85, sputter: 0.2, bendEnd: 5 })),
  synth('squeak-tiny', 'Tiny squeak', 19, P({ length: 0.5, pitch: 1, wetness: 0, squeak: 0.8, rumble: 0, volume: 0.8, sputter: 0.15 })),
  synth('silent-hiss', 'Sneaky hiss', 20, P({ length: 2, pitch: 0.7, wetness: 0.05, rumble: 0, volume: 0.15, tone: 0.02, sputter: 0.1 })),
  synth('cushion-long', 'Long cushion', 21, P({ length: 2, pitch: 0.6, wetness: 0.04, squeak: 0.4, rumble: 0.15, volume: 0.95, sputter: 0.95, flapRate: 0.7 })),
  synth('pfft-brrrap', 'Pfft… brrrap… squeak', 22, P({ length: 0.35, pitch: 0.6, volume: 0.6, tone: 0.2, sputter: 0.2 }), [
    { params: P({ length: 1.1, pitch: 0.25, wetness: 0.4, rumble: 0.7, volume: 1, sputter: 0.8 }), gap: 0.25 },
    { params: P({ length: 0.45, pitch: 0.95, squeak: 1, rumble: 0, volume: 0.8, sputter: 0.1 }), gap: 0.15 },
  ]),
];

const item = (sound: string, weight = 1) => ({ sound, weight });
const PRESET_FARTS = ['fart.short', 'fart.long', 'fart.squeaky', 'fart.rumble', 'fart.silent', 'fart.cushion'];
const REAL_FARTS = ['fart2.short', 'fart2.long', 'fart2.squeaky', 'fart2.rumble', 'fart2.silent', 'fart2.wet', 'fart2.flappy', 'fart2.multi'];

export const STARTER_GROUPS: readonly SoundGroup[] = [
  { id: 'group.short', name: 'Short pops', starter: true, items: [item('fart2.short', 4), item('fart2.flappy')] },
  { id: 'group.long', name: 'Long and loud', starter: true,
    items: [item('fart2.long', 3), item('fart2.rumble', 2), item('fart2.multi'), item('fart2.texture')] },
  { id: 'group.wet', name: 'Wet', starter: true, items: [item('fart2.wet', 3), item('fart2.long')] },
  { id: 'group.squeaky', name: 'Squeaky', starter: true, items: [item('fart2.squeaky', 3), item('fart2.short')] },
  { id: 'group.silent', name: 'Silent', starter: true, items: [item('fart2.silent', 3)] },
  { id: 'group.cushion', name: 'Cushion', starter: true, items: [item('fart2.cushion', 3)] },
  { id: 'group.all', name: 'All farts', starter: true, items: REAL_FARTS.map((id) => item(id)) },
  { id: 'group.cartoon', name: 'Cartoon farts', starter: true,
    items: [...PRESET_FARTS.map((id) => item(id)), ...STARTER_SOUNDS.map((s) => item(s.id))] },
];

const SOUNDS_BY_ID = new Map(STARTER_SOUNDS.map((s) => [s.id, s]));
const GROUPS_BY_ID = new Map(STARTER_GROUPS.map((g) => [g.id, g]));

export const starterSound = (id: string): MySound | undefined => SOUNDS_BY_ID.get(id);
export const starterGroup = (id: string): SoundGroup | undefined => GROUPS_BY_ID.get(id);
