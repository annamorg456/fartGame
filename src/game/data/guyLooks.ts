// The other guys' looks (docs/GAME_PLAN.md §9; CLAUDE.md fixed rules): from the films' cast presets, 20 to 26, light
// skin, brown eyes, a short cut (short or side part; never bald or slicked), his underwear in sessions (Bare is about
// her), a t-shirt and jeans when dressed. They never fart. Pure data, read by scene/cast.ts.
import type { GuyId } from '../core/contracts.ts';

export interface GuyLook {
  name: string;
  preset: string;
  hair: 'hair.short' | 'hair.side_part';
  hairColor: string;
  skin: string;
  shirt: string;
  underwearColor: string;
  offset: number;
}

export const GUY_LOOKS: Readonly<Record<GuyId, GuyLook>> = {
  luca: { name: 'Luca', preset: 'preset.liam', hair: 'hair.short', hairColor: '#6b3a22', skin: '#f0d3be', shirt: '#7a8c5b', underwearColor: '#1f1f22', offset: 0.45 },
  marco: { name: 'Marco', preset: 'preset.marcus', hair: 'hair.side_part', hairColor: '#2b1d14', skin: '#ecc9ad', shirt: '#8a5a44', underwearColor: '#2f3e5c', offset: 0.55 },
};
