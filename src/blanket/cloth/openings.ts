// Where the baked cloth opens (SPEC §44.2, BLQ2): the gap between the cloth's hems and the mattress. Per frame, each
// side hem and the foot hem is "open" where it is lifted above the mattress top by more than OPEN_GAP (a hem that hangs
// or lies on the mattress is closed); the open area is the lifted height summed along the hem, the opening's place its
// area-weighted center. The head hem lies on the sleepers, so it opens when it is lifted high above them or thrown
// back toward the foot. The bake vents its gas pockets by the open area (pressure.ts); the app turns upward crossings
// of OPEN_AREA into the release events (coverState.ts), with BL3's derived releases as the fallback while unbaked.
// Pure.
import type { BedSupport } from '../model.ts';

export type Hem = 'l' | 'r' | 'head' | 'foot';
export const HEMS: readonly Hem[] = ['l', 'r', 'head', 'foot'];

/** Per hem: open area (m²), center x, z (bed space); then the head hem's mean z. */
export const OPENING_FLOATS = HEMS.length * 3 + 1;
/** A side or foot hem counts as open above the mattress top plus this (m). */
export const OPEN_GAP = 0.07;
/** The head hem counts as open above the mattress top plus this (high above lying bodies, m). */
export const HEAD_GAP = 0.5;
/** Open area (m²) that lets the gas out (about 40 cm of hem lifted 8 cm above the gap). */
export const OPEN_AREA = 0.03;
/** The head hem thrown back toward the foot by more than this (m) within HEAD_WINDOW (s) opens the head end. */
export const HEAD_THROW = 0.3;
export const HEAD_WINDOW = 0.5;

const hemIndex = (h: Hem): number => HEMS.indexOf(h);

/**
 * Openings of one frame of cloth positions (`x`, 3 per particle of an (na + 1) × (nw + 1) grid, head hem row 0, right
 * hem column 0) into out[o …o + OPENING_FLOATS). `da` / `dw`: rest spacing along and across.
 */
export function hemOpenings(x: ArrayLike<number>, na: number, nw: number, da: number, dw: number, s: BedSupport,
  out: Float32Array | Float64Array, o = 0): void {
  out.fill(0, o, o + OPENING_FLOATS);
  const row = nw + 1;
  const hem = (h: Hem, count: number, index: (k: number) => number, spacing: number, gap: number): void => {
    let area = 0;
    let cx = 0;
    let cz = 0;
    for (let k = 0; k < count; k++) {
      const p = index(k) * 3;
      const lift = x[p + 1]! - (s.top + gap);
      if (!(lift > 0)) continue;
      const a = lift * spacing;
      area += a;
      cx += x[p]! * a;
      cz += x[p + 2]! * a;
    }
    const b = o + hemIndex(h) * 3;
    out[b] = area;
    out[b + 1] = area > 0 ? cx / area : 0;
    out[b + 2] = area > 0 ? cz / area : 0;
  };
  hem('l', na + 1, (i) => i * row + nw, da, OPEN_GAP);
  hem('r', na + 1, (i) => i * row, da, OPEN_GAP);
  hem('foot', nw + 1, (j) => na * row + j, dw, OPEN_GAP);
  hem('head', nw + 1, (j) => j, dw, HEAD_GAP);
  let z = 0;
  for (let j = 0; j <= nw; j++) z += x[j * 3 + 2]!;
  out[o + HEMS.length * 3] = z / (nw + 1);
}

/** The total open area of a frame (what vents the gas). */
export function openArea(o: ArrayLike<number>, at = 0): number {
  let a = 0;
  for (let h = 0; h < HEMS.length; h++) a += o[at + h * 3]!;
  return a;
}

/** A moment the cloth opens: where (bed space) and how wide. */
export interface ClothOpening {
  t: number;
  hem: Hem;
  x: number;
  z: number;
  area: number;
}

/**
 * The openings over a baked series (OPENING_FLOATS per frame at `fps`; `valid(f)` false for frames not baked): every
 * upward crossing of OPEN_AREA by a hem's open area (re-armed once it falls below half of it), and every head hem
 * thrown back more than HEAD_THROW within HEAD_WINDOW (re-armed once it stops).
 */
export function openingEvents(series: ArrayLike<number>, frames: number, fps: number, valid: (f: number) => boolean = () => true): ClothOpening[] {
  const out: ClothOpening[] = [];
  const armed = HEMS.map(() => true);
  let headArmed = true;
  const back = Math.max(1, Math.round(HEAD_WINDOW * fps));
  for (let f = 0; f < frames; f++) {
    if (!valid(f)) continue;
    const o = f * OPENING_FLOATS;
    HEMS.forEach((hem, h) => {
      const area = series[o + h * 3]!;
      if (area > OPEN_AREA && armed[h]) {
        out.push({ t: f / fps, hem, x: series[o + h * 3 + 1]!, z: series[o + h * 3 + 2]!, area });
        armed[h] = false;
      } else if (area < OPEN_AREA * 0.5) {
        armed[h] = true;
      }
    });
    const prev = f - back;
    if (prev >= 0 && valid(prev)) {
      const z = series[o + HEMS.length * 3]!;
      const thrown = z - series[prev * OPENING_FLOATS + HEMS.length * 3]!;
      if (thrown > HEAD_THROW && headArmed) {
        out.push({ t: f / fps, hem: 'head', x: 0, z, area: OPEN_AREA * 2 });
        headArmed = false;
      } else if (thrown < HEAD_THROW * 0.3) {
        headArmed = true;
      }
    }
  }
  return out.sort((a, b) => a.t - b.t || hemIndex(a.hem) - hemIndex(b.hem));
}

/** The opening of a hem nearest in time to t within `within` seconds, or null. */
export function openingNear(openings: readonly ClothOpening[], t: number, within: number, hem?: Hem): ClothOpening | null {
  let best: ClothOpening | null = null;
  for (const o of openings) {
    if (hem && o.hem !== hem) continue;
    const d = Math.abs(o.t - t);
    if (d <= within && (!best || d < Math.abs(best.t - t))) best = o;
  }
  return best;
}
