// Sound presets (SPEC §24, P3): the six fart presets (short, long, squeaky, rumble, silent, cushion), the SFX
// (cushion deflate, glass break) and the procedural cough and laugh. Each preset is a generator plus saved synth
// params; every value stays editable on the clip. `renderSound` turns a synth source into samples.
// SND2 (§24.4): a source may carry a `base` (real recording, real texture, physical model, imported file); absent =
// the cartoon synth. The real-based fart presets (`fart2.*`, versioned ids) are the defaults now; the P3 presets keep
// their ids as "Cartoon …", so clips saved before SND2 render exactly as before.
// Follow-up #38: one `lib.<category>` preset per recorded sound library category (voices, foley, ambiences; generator
// `sample`: a recording base and the shared controls, nothing synthesized).
import { baseDryLength, renderBase, resolveRecordingBase, type SampleProvider } from './bases/render.ts';
import { currentLibrary } from './bases/library.ts';
import { cleanBase, type SoundBase } from './bases/types.ts';
import { type ChainPart, chainLayout, chainSeconds, cleanChain, mixParts, type PartSpan } from './chain.ts';
import { SAMPLE_RATE } from './dsp.ts';
import { hasSynthEffects, synthEffects, synthTail } from './effects.ts';
import { FOLEY_PRESETS, renderFoley } from './foley/library.ts';
import { LIBRARY_CATEGORIES, libraryPresetId } from './library/catalog.ts';
import { renderCough, renderDeflate, renderGlass, renderLaugh, renderSpray } from './sfx.ts';
import { cleanSynthParams, DEFAULT_SYNTH_PARAMS, dryLength, renderFart, type SynthParamKey, type SynthParams } from './synth.ts';

export type SoundGenerator = 'fart' | 'deflate' | 'glass' | 'spray' | 'cough' | 'laugh' | 'foley' | 'sample';
/** QR10: 'Foley' = the derived footsteps, rustles, creaks and thumps (foley/library.ts). #38: 'Ambience' = room loops. */
export type SoundCategory = 'Farts' | 'Effects' | 'Voices' | 'Foley' | 'Ambience';

export interface SoundPreset {
  id: string;
  label: string;
  group: SoundCategory;
  description: string;
  generator: SoundGenerator;
  params: SynthParams;
  /** SND2: the base (absent = the cartoon synth). */
  base?: SoundBase;
}

/** A synth clip source (SPEC §24 `AudioClip.source`). SND1: `chain` = up to three more parts played after it. */
export interface SynthSource {
  type: 'synth';
  preset: string;
  params: SynthParams;
  seed: number;
  chain?: ChainPart[];
  /** SND2 (§24.4): how the sound is generated before the shared controls (absent = the cartoon synth). */
  base?: SoundBase;
}

const P = (over: Partial<SynthParams>): SynthParams => ({ ...DEFAULT_SYNTH_PARAMS, ...over });

/** A real-based fart preset (SND2): a recording picked from a category by the event's seed. */
const real = (id: string, label: string, description: string, base: SoundBase, over: Partial<SynthParams> = {}): SoundPreset => ({
  id: `fart2.${id}`, label, group: 'Farts', generator: 'fart', description, base, params: P({ length: 0.8, pitch: 0.5, volume: 0.95, ...over }),
});

export const SOUND_PRESETS: readonly SoundPreset[] = [
  real('short', 'Short', 'A real short pop', { kind: 'recording', category: 'short' }, { length: 0.4 }),
  real('long', 'Long', 'A real long one', { kind: 'recording', category: 'long' }, { length: 2.2 }),
  real('squeaky', 'Squeaky', 'A real squeaky one', { kind: 'recording', category: 'squeaky' }),
  real('rumble', 'Rumble', 'A real deep, rumbly one', { kind: 'recording', category: 'deep' }, { length: 1.2 }),
  real('silent', 'Silent', 'A real airy, almost silent one', { kind: 'recording', category: 'airy' }, { length: 1.2, volume: 0.3 }),
  real('cushion', 'Cushion', 'A real whoopee cushion', { kind: 'recording', category: 'cushion' }),
  real('wet', 'Wet', 'A real wet one', { kind: 'recording', category: 'wet' }),
  real('flappy', 'Flappy', 'A real flappy one', { kind: 'recording', category: 'flappy' }, { length: 1.2 }),
  real('multi', 'Multi-part', 'A real one in several parts', { kind: 'recording', category: 'multi' }, { length: 1.6 }),
  real('texture', 'Real texture', 'Grains of real recordings, any length', { kind: 'texture', category: 'long' }, { length: 2 }),
  real('physical', 'Physical model', 'A modelled flapping valve', { kind: 'physical' }, { length: 1.2 }),
  {
    id: 'fart.short', label: 'Cartoon short', group: 'Farts', generator: 'fart', description: 'A quick pop',
    params: P({ length: 0.32, pitch: 0.5, wetness: 0.15, squeak: 0, rumble: 0.25, volume: 0.95, tone: 1, sputter: 0.35 }),
  },
  {
    id: 'fart.long', label: 'Cartoon long', group: 'Farts', generator: 'fart', description: 'A long, wobbly one',
    params: P({ length: 2.4, pitch: 0.38, wetness: 0.35, squeak: 0.12, rumble: 0.35, volume: 0.9, tone: 1, sputter: 0.6 }),
  },
  {
    id: 'fart.squeaky', label: 'Cartoon squeaky', group: 'Farts', generator: 'fart', description: 'High and tight, squeaks at the end',
    params: P({ length: 1.1, pitch: 0.9, wetness: 0.05, squeak: 0.9, rumble: 0, volume: 0.85, tone: 1, sputter: 0.25 }),
  },
  {
    id: 'fart.rumble', label: 'Cartoon rumble', group: 'Farts', generator: 'fart', description: 'A deep, rolling rumble',
    params: P({ length: 1.9, pitch: 0.03, wetness: 0.3, squeak: 0, rumble: 1, volume: 1, tone: 0.9, sputter: 0.7 }),
  },
  {
    id: 'fart.silent', label: 'Cartoon silent', group: 'Farts', generator: 'fart', description: 'An almost silent hiss',
    params: P({ length: 2.6, pitch: 0.6, wetness: 0.08, squeak: 0, rumble: 0, volume: 0.18, tone: 0.05, sputter: 0.15 }),
  },
  {
    id: 'fart.cushion', label: 'Cartoon cushion', group: 'Farts', generator: 'fart', description: 'Rubbery whoopee cushion buzz',
    params: P({ length: 1.25, pitch: 0.62, wetness: 0.04, squeak: 0.35, rumble: 0.15, volume: 0.95, tone: 1, sputter: 0.95 }),
  },
  {
    id: 'sfx.deflate', label: 'Cushion deflate', group: 'Effects', generator: 'deflate', description: 'Air escaping through the rubber nozzle',
    params: P({ length: 1.1, pitch: 0.5, volume: 0.8 }),
  },
  {
    id: 'sfx.glass', label: 'Glass break', group: 'Effects', generator: 'glass', description: 'The stink bomb vial shatters',
    params: P({ length: 1.2, pitch: 0.5, volume: 0.9 }),
  },
  {
    id: 'sfx.spray', label: 'Spray can', group: 'Effects', generator: 'spray', description: 'Aerosol hiss (P4 spray can, air freshener)',
    params: P({ length: 2, pitch: 0.5, volume: 0.6 }),
  },
  {
    id: 'voice.cough', label: 'Cough (procedural)', group: 'Voices', generator: 'cough', description: 'Synthetic cough (first attempt)',
    params: P({ length: 0.9, pitch: 0.4, volume: 0.85 }),
  },
  {
    id: 'voice.laugh', label: 'Laugh (procedural)', group: 'Voices', generator: 'laugh', description: 'Synthetic "ha-ha-ha" (first attempt)',
    params: P({ length: 1.4, pitch: 0.4, volume: 0.85 }),
  },
  ...FOLEY_PRESETS,
  // Follow-up #38: the recorded library, one preset per category (the seed picks the recording).
  ...LIBRARY_CATEGORIES.map((c): SoundPreset => ({
    id: libraryPresetId(c.id), label: c.label, group: c.kind === 'voice' ? 'Voices' : c.kind === 'foley' ? 'Foley' : 'Ambience',
    generator: 'sample', description: `A real recording (${c.label.toLowerCase()}), picked by the seed`,
    base: { kind: 'recording', category: c.id }, params: P({ length: 1, pitch: 0.5, volume: c.volume }),
  })),
];

export const FART_SOUND_IDS = SOUND_PRESETS.filter((s) => s.group === 'Farts').map((s) => s.id);
/** SND2: the real-based fart presets (the defaults) and the P3 cartoon ones. */
export const REAL_FART_IDS = FART_SOUND_IDS.filter((id) => id.startsWith('fart2.'));
export const CARTOON_FART_IDS = FART_SOUND_IDS.filter((id) => id.startsWith('fart.'));

const BY_ID = new Map(SOUND_PRESETS.map((s) => [s.id, s]));

export const soundPreset = (id: string): SoundPreset | undefined => BY_ID.get(id);
export const isSoundPresetId = (id: string): boolean => BY_ID.has(id);

/** Which params each generator reads (the clip inspector shows only these). */
export const GENERATOR_PARAMS: Readonly<Record<SoundGenerator, readonly SynthParamKey[]>> = {
  fart: ['length', 'pitch', 'wetness', 'squeak', 'rumble', 'tone', 'sputter', 'volume'],
  deflate: ['length', 'pitch', 'volume'],
  glass: ['length', 'pitch', 'volume'],
  spray: ['length', 'pitch', 'volume'],
  cough: ['length', 'pitch', 'volume'],
  laugh: ['length', 'pitch', 'volume'],
  foley: ['length', 'pitch', 'tone', 'volume'],
  sample: ['pitch', 'volume'],
};

/** The default sound of a fart event per particle preset (SPEC §24: every fart event gets a linked synth clip). */
const FOR_PARTICLE_PRESET: Readonly<Record<string, string>> = {
  'fart-puff': 'fart2.short',
  'big-cloud': 'fart2.rumble',
  'silent-deadly': 'fart2.silent',
  trail: 'fart2.long',
  'stink-lines': 'fart2.squeaky',
  'room-fog': 'fart2.rumble',
  'spray-jet': 'sfx.spray',
  'fresh-mist': 'sfx.spray',
};

export const soundForParticlePreset = (particlePresetId: string): string => FOR_PARTICLE_PRESET[particlePresetId] ?? 'fart2.short';

/**
 * A synth source from a preset (its saved params) and a seed. SND2: a recording base picked from a category is
 * resolved now (the recording and its length are stored), when the library has loaded.
 */
export function synthSource(presetId: string, seed: number): SynthSource {
  const preset = soundPreset(presetId) ?? SOUND_PRESETS[0]!;
  const s = Math.floor(Math.abs(seed));
  const out: SynthSource = { type: 'synth', preset: preset.id, params: { ...preset.params }, seed: s };
  if (preset.base) out.base = preset.base.kind === 'recording' ? resolveRecordingBase(preset.base, s, currentLibrary()) : structuredClone(preset.base);
  return out;
}

type SourceSpec = Pick<SynthSource, 'preset' | 'params' | 'seed' | 'chain' | 'base'>;

const generatorOf = (presetId: string): SoundGenerator => soundPreset(presetId)?.generator ?? 'fart';

/** Seconds of one part before its echo: SND1 speed applies to the fart generator only; SND2 bases have their own. */
const partDry = (generator: SoundGenerator, base?: SoundBase) => (p: SynthParams): number =>
  generator === 'sample' ? (base ? baseDryLength(base, p) : p.length) : generator !== 'fart' ? p.length : base ? baseDryLength(base, p) : dryLength(p);

/** Where each part of a source plays (a single sound is one part; chained parts share the base). */
export function sourceParts(source: Pick<SynthSource, 'preset' | 'params' | 'seed' | 'chain' | 'base'>): PartSpan[] {
  const base = cleanBase(source.base);
  return chainLayout(cleanSynthParams(source.params), source.chain, source.seed, partDry(generatorOf(source.preset), base), synthTail);
}

/** Seconds of a synth source: its length at its speed, plus a room's echo and any chained parts (SND1). */
export function synthDuration(source: Pick<SynthSource, 'params'> & Partial<Pick<SynthSource, 'preset' | 'chain' | 'base'>>): number {
  const p = cleanSynthParams(source.params);
  if (!source.base && !source.chain?.length && !hasSynthEffects(p) && p.speed === undefined) return p.length;
  return chainSeconds(sourceParts({ preset: source.preset ?? 'fart.short', params: p, seed: 0, chain: source.chain, base: source.base }));
}

/** One part: the generator's (or the SND2 base's) dry render, then surface, muffle and room. */
function renderPart(generator: SoundGenerator, params: SynthParams, seed: number, sampleRate: number, base?: SoundBase, provider?: SampleProvider,
  presetId = ''): Float32Array {
  let dry: Float32Array;
  if ((generator === 'fart' || generator === 'sample') && base) return synthEffects(renderBase(base, params, seed, sampleRate, provider), params, seed, sampleRate);
  switch (generator) {
    case 'deflate': dry = renderDeflate(params, seed, sampleRate); break;
    case 'glass': dry = renderGlass(params, seed, sampleRate); break;
    case 'spray': dry = renderSpray(params, seed, sampleRate); break;
    case 'cough': dry = renderCough(params, seed, sampleRate); break;
    case 'laugh': dry = renderLaugh(params, seed, sampleRate); break;
    case 'foley': dry = renderFoley(presetId, params, seed, sampleRate); break;
    case 'sample': dry = new Float32Array(Math.max(1, Math.round(params.length * sampleRate))); break;
    default: dry = renderFart(params, seed, sampleRate);
  }
  return synthEffects(dry, params, seed, sampleRate);
}

/**
 * Renders a synth source into mono samples (a chain renders its parts back to back). SND2: `provider` supplies the
 * recordings and files a base reads (missing ones render as silence of the right length).
 */
export function renderSound(source: SourceSpec, sampleRate = SAMPLE_RATE, provider?: SampleProvider): Float32Array {
  const generator = generatorOf(source.preset);
  const params = cleanSynthParams(source.params);
  const base = cleanBase(source.base);
  if (!source.chain?.length) return renderPart(generator, params, source.seed, sampleRate, base, provider, source.preset);
  const spans = sourceParts({ ...source, params, base });
  let offset = 0;
  const rendered = spans.map((span, i) => {
    if (i > 0) offset += Math.round((spans[i - 1]!.dry) * sampleRate) + Math.round((span.start - spans[i - 1]!.start - spans[i - 1]!.dry) * sampleRate);
    return { samples: renderPart(generator, span.params, span.seed, sampleRate, base, provider, source.preset), offset };
  });
  return mixParts(rendered);
}

/** Cache key of a synth source (the rendered buffer depends on nothing else). */
export const synthKey = (source: SourceSpec): string => {
  const base = `synth:${source.preset}:${source.seed}:${JSON.stringify(cleanSynthParams(source.params))}`;
  const chain = cleanChain(source.chain);
  const key = chain ? `${base}:chain:${JSON.stringify(chain)}` : base;
  const sndBase = cleanBase(source.base);
  return sndBase ? `${key}:base:${JSON.stringify(sndBase)}` : key;
};
