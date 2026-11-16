// QR5 (SPEC §43.5): the face detail settings of a character (Face tab → Face detail), stored as
// `CharacterEntity.faceDetail` (absent = the defaults: intensity 1, asymmetry 0.5, accompaniment, micro-expressions
// and mouth shapes on). Writing the defaults back removes the field. Pure.

export interface FaceDetailSettings {
  /** Strength of every expression preset (0–1.5). */
  intensity: number;
  /** Seeded left/right difference in strength and timing (0 symmetric – 1). */
  asymmetry: number;
  /** Automatic accompaniment (brows with surprise and speech, Duchenne squint, nostrils, pressed lips, …). */
  accompany: boolean;
  /** Subtle brow and mouth-corner motion while idle and listening. */
  micro: boolean;
  /** Lip sync v2: mouth shapes from the voice's band energies (off: V1 amplitude only). */
  lipSync: boolean;
}

export const DEFAULT_FACE_DETAIL: Readonly<FaceDetailSettings> = {
  intensity: 1, asymmetry: 0.5, accompany: true, micro: true, lipSync: true,
};

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const num = (v: unknown, fallback: number, lo: number, hi: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** The settings of a character (defaults where absent or invalid). */
export function faceDetailOf(entity: { faceDetail?: Partial<FaceDetailSettings> | undefined }): FaceDetailSettings {
  const p = entity.faceDetail;
  if (!p) return { ...DEFAULT_FACE_DETAIL };
  return {
    intensity: num(p.intensity, DEFAULT_FACE_DETAIL.intensity, 0, 1.5),
    asymmetry: num(p.asymmetry, DEFAULT_FACE_DETAIL.asymmetry, 0, 1),
    accompany: bool(p.accompany, DEFAULT_FACE_DETAIL.accompany),
    micro: bool(p.micro, DEFAULT_FACE_DETAIL.micro),
    lipSync: bool(p.lipSync, DEFAULT_FACE_DETAIL.lipSync),
  };
}

export function mergeFaceDetail(current: FaceDetailSettings, change: Partial<FaceDetailSettings>): FaceDetailSettings {
  return faceDetailOf({ faceDetail: { ...current, ...change } });
}

export function isDefaultFaceDetail(p: FaceDetailSettings): boolean {
  return (Object.keys(DEFAULT_FACE_DETAIL) as Array<keyof FaceDetailSettings>).every((k) => p[k] === DEFAULT_FACE_DETAIL[k]);
}
