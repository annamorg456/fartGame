// QR5 (SPEC §43.5): the 52 ARKit-style facial units, baked per sex from the CC0 Faceunits 01 pack as morphs of the same
// name (`config/faces.json` `units`; `Left` = the character's left), and the expression presets made of them. Mixing
// sums the layers (presets, single-unit keys, accompaniment, micro-expressions, lip sync), clamps every unit to 0–1
// and resolves the pairs that fight (left/right shifts, smile against frown, wide eyes against closed lids, lips
// closed only as far as the jaw opens). Pure data and math.

export const FACE_UNITS = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
  'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
  'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft',
  'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight',
  'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight',
  'tongueOut',
] as const;

export type FaceUnit = typeof FACE_UNITS[number];
export type UnitWeights = Partial<Record<FaceUnit, number>>;

const UNIT_SET: ReadonlySet<string> = new Set(FACE_UNITS);
export const isFaceUnit = (name: string): name is FaceUnit => UNIT_SET.has(name);

/** Face row blocks: `face.<preset>` (P2) or, advanced, `face.unit.<unit>` (QR5). */
export const unitClipId = (unit: FaceUnit): string => `face.unit.${unit}`;
export function unitOfClip(clipId: string): FaceUnit | null {
  if (!clipId.startsWith('face.unit.')) return null;
  const name = clipId.slice(10);
  return isFaceUnit(name) ? name : null;
}

export const UNIT_GROUPS: ReadonlyArray<{ id: string; label: string; units: readonly FaceUnit[] }> = [
  { id: 'brows', label: 'Brows', units: FACE_UNITS.filter((u) => u.startsWith('brow')) },
  { id: 'eyes', label: 'Eyes', units: FACE_UNITS.filter((u) => u.startsWith('eye')) },
  { id: 'cheeks', label: 'Cheeks and nose', units: FACE_UNITS.filter((u) => u.startsWith('cheek') || u.startsWith('nose')) },
  { id: 'jaw', label: 'Jaw', units: FACE_UNITS.filter((u) => u.startsWith('jaw')) },
  { id: 'mouth', label: 'Mouth', units: FACE_UNITS.filter((u) => u.startsWith('mouth') || u === 'tongueOut') },
];

/** "browOuterUpLeft" → "Brow outer up (L)". */
export function unitLabel(unit: FaceUnit): string {
  const side = unit.endsWith('Left') ? ' (L)' : unit.endsWith('Right') ? ' (R)' : '';
  const core = unit.replace(/(Left|Right)$/, '');
  const words = core.replace(/([A-Z])/g, ' $1').toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1) + side;
}

/** The unit on the other side (center units map to themselves; mouthLeft ↔ mouthRight, jawLeft ↔ jawRight). */
export function mirrorUnit(unit: FaceUnit): FaceUnit {
  const swapped = unit.endsWith('Left') ? `${unit.slice(0, -4)}Right` : unit.endsWith('Right') ? `${unit.slice(0, -5)}Left` : unit;
  return isFaceUnit(swapped) ? swapped : unit;
}

/** Which side a unit acts on: the shift units (jawLeft, mouthRight) act on the whole mouth, so they are center. */
export function unitSide(unit: FaceUnit): 'l' | 'r' | 'c' {
  if (unit === 'jawLeft' || unit === 'jawRight' || unit === 'mouthLeft' || unit === 'mouthRight') return 'c';
  return unit.endsWith('Left') ? 'l' : unit.endsWith('Right') ? 'r' : 'c';
}

/** Adds `w × scale` into `out` (no clamping: `clampUnits` does it once at the end). */
export function addUnits(out: UnitWeights, w: UnitWeights, scale = 1): UnitWeights {
  if (scale === 0) return out;
  for (const [k, v] of Object.entries(w) as Array<[FaceUnit, number]>) {
    if (!Number.isFinite(v) || v === 0) continue;
    out[k] = (out[k] ?? 0) + v * scale;
  }
  return out;
}

/** Both sides of a symmetric unit: `pair('mouthSmile', 0.5)` → { mouthSmileLeft: 0.5, mouthSmileRight: 0.5 }. */
export function pair(core: string, v: number, right = v): UnitWeights {
  const out: UnitWeights = {};
  const l = `${core}Left`;
  const r = `${core}Right`;
  if (isFaceUnit(l)) out[l] = v;
  if (isFaceUnit(r)) out[r] = right;
  return out;
}

const clamp01 = (v: number | undefined): number => (v === undefined || !Number.isFinite(v) ? 0 : Math.min(1, Math.max(0, v)));

/** Opposite pulls on one region: the stronger one wins by the difference. */
const NET_PAIRS: ReadonlyArray<readonly [FaceUnit, FaceUnit]> = [
  ['jawLeft', 'jawRight'], ['mouthLeft', 'mouthRight'],
  ['mouthSmileLeft', 'mouthFrownLeft'], ['mouthSmileRight', 'mouthFrownRight'],
  ['eyeLookUpLeft', 'eyeLookDownLeft'], ['eyeLookUpRight', 'eyeLookDownRight'],
  ['eyeLookInLeft', 'eyeLookOutLeft'], ['eyeLookInRight', 'eyeLookOutRight'],
];

/**
 * Final unit weights: every unit 0–1 (negative and non-finite values read as 0), opposite pairs netted, wide eyes give
 * way to closing lids, squints and blinks never close past shut, and `mouthClose` (lips together over an open jaw)
 * never exceeds the jaw opening. Only non-zero units are returned.
 */
export function clampUnits(w: UnitWeights): UnitWeights {
  const v: Record<string, number> = {};
  for (const u of FACE_UNITS) {
    const x = w[u];
    if (x !== undefined && Number.isFinite(x) && x > 0) v[u] = x;
  }
  for (const [a, b] of NET_PAIRS) {
    const x = v[a] ?? 0;
    const y = v[b] ?? 0;
    if (x > 0 && y > 0) {
      v[a] = Math.max(0, x - y);
      v[b] = Math.max(0, y - x);
    }
  }
  for (const s of ['Left', 'Right']) {
    const blink = clamp01(v[`eyeBlink${s}`]);
    if (v[`eyeWide${s}`] !== undefined) v[`eyeWide${s}`] = clamp01(v[`eyeWide${s}`]) * (1 - blink);
    // A squint narrows the lids too: together with a blink they stop at closed.
    if (v[`eyeSquint${s}`] !== undefined) v[`eyeSquint${s}`] = Math.min(clamp01(v[`eyeSquint${s}`]), 1 - 0.5 * blink);
  }
  const out: UnitWeights = {};
  for (const u of FACE_UNITS) {
    const x = clamp01(v[u]);
    if (x > 1e-4) out[u] = x;
  }
  if (out.mouthClose !== undefined) {
    const close = Math.min(out.mouthClose, out.jawOpen ?? 0);
    if (close > 1e-4) out.mouthClose = close;
    else delete out.mouthClose;
  }
  return out;
}
