// Foley and room sound settings (SPEC §43.10, QR10): `SceneDoc.foley` stores only what differs from the defaults
// (automatic foley on, every category at 1, room acoustics on at amount 1, renders follow the camera). Pure.
// Follow-up #38: two more volume groups: the characters' automatic voices (reactions, giggles) and the room ambience.

/** Volume groups of the derived sounds (each 0–2 in the Sound settings). */
export type FoleyCategory = 'footsteps' | 'cloth' | 'furniture' | 'blanket' | 'impacts' | 'voices' | 'ambience';
export const FOLEY_CATEGORIES: readonly FoleyCategory[] = ['footsteps', 'cloth', 'furniture', 'blanket', 'impacts', 'voices', 'ambience'];
export const FOLEY_CATEGORY_LABELS: Readonly<Record<FoleyCategory, string>> = {
  footsteps: 'Footsteps', cloth: 'Cloth', furniture: 'Furniture creaks', blanket: 'Blanket', impacts: 'Thumps and thuds',
  voices: 'Reaction voices', ambience: 'Room ambience',
};

/** As stored in the document (every field optional; absent = default). */
export interface FoleySettings {
  /** Automatic foley derived from the motion (absent = on). */
  enabled?: boolean;
  /** Per-category volume 0–2 (absent = 1). */
  volumes?: Partial<Record<FoleyCategory, number>>;
  /** Room reverb and muffling in boxes and under blankets (absent = on). */
  acoustics?: boolean;
  /** Reverb amount 0–2 (absent = 1). */
  reverb?: number;
  /** Video renders: sounds pan and fade with the rendering camera (absent = on). */
  followCamera?: boolean;
}

export interface ResolvedFoley {
  enabled: boolean;
  volumes: Record<FoleyCategory, number>;
  acoustics: boolean;
  reverb: number;
  followCamera: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

export function resolveFoley(s: FoleySettings | undefined): ResolvedFoley {
  const volumes = {} as Record<FoleyCategory, number>;
  for (const c of FOLEY_CATEGORIES) volumes[c] = clamp(s?.volumes?.[c] ?? 1, 0, 2);
  return {
    enabled: s?.enabled !== false,
    volumes,
    acoustics: s?.acoustics !== false,
    reverb: clamp(s?.reverb ?? 1, 0, 2),
    followCamera: s?.followCamera !== false,
  };
}

/** The stored form of resolved settings: only what differs from the defaults (undefined when nothing does). */
export function storedFoley(r: ResolvedFoley): FoleySettings | undefined {
  const out: FoleySettings = {};
  if (!r.enabled) out.enabled = false;
  const volumes: Partial<Record<FoleyCategory, number>> = {};
  for (const c of FOLEY_CATEGORIES) if (Math.abs(r.volumes[c] - 1) > 1e-6) volumes[c] = clamp(r.volumes[c], 0, 2);
  if (Object.keys(volumes).length) out.volumes = volumes;
  if (!r.acoustics) out.acoustics = false;
  if (Math.abs(r.reverb - 1) > 1e-6) out.reverb = clamp(r.reverb, 0, 2);
  if (!r.followCamera) out.followCamera = false;
  return Object.keys(out).length ? out : undefined;
}
