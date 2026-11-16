// Pressure marks (FLESH2, SPEC §39.4): skin pressed by a FLESH1 contact (a seat, a hand, a stacked body) blanches
// while the press lasts, then flushes pink when released (reactive hyperemia) and fades over about 3 s. A mark is an
// imprint fixed to the bone under it (a sphere in that bone's space), so it follows the body after it stands up.
// The history is a window of imprints recorded on an absolute 10 Hz grid of scene times; the tint at t is a pure
// function of that window (playback and frame-by-frame rendering record the same grid points). Pure: no three.js.

export type Vec3 = [number, number, number];

/** Grid rate of the history (Hz) and how far back it reaches (s). */
export const PRESSURE_RATE = 10;
export const PRESSURE_WINDOW = 4;
/** Marks drawn at once (skin uniforms). */
export const MAX_MARKS = 4;

/** Blanching while pressed: up over 0.6 s, scaled by the press depth (full at 1.5 cm). */
export function paleWhilePressed(pressedFor: number, depth: number): number {
  const t = Math.min(1, Math.max(0, pressedFor / 0.6));
  return t * t * (3 - 2 * t) * Math.min(1, Math.max(0, depth / 0.015));
}

/**
 * Tint after release: `pale` refills within about 0.4 s, `pink` rises in 0.2 s and fades over about 3 s (< 5% left at
 * 3 s); both scale with how long and how deep it was pressed.
 */
export function afterRelease(releasedAgo: number, pressedFor: number, depth: number): { pale: number; pink: number } {
  if (releasedAgo < 0) return { pale: 0, pink: 0 };
  const strength = Math.min(1, pressedFor / 2) * Math.min(1, Math.max(0, depth / 0.015));
  const pale = paleWhilePressed(pressedFor, depth) * Math.exp(-releasedAgo / 0.12);
  const pink = strength * (1 - Math.exp(-releasedAgo / 0.2)) * Math.exp(-releasedAgo / 0.95);
  return { pale, pink };
}

export interface Imprint {
  /** Stable per contact and body part ('surface|pelvis', 'hand:<id>:l|upperarm_r' …). */
  key: string;
  /** Bone the mark is fixed to and the mark's center in that bone's space. */
  bone: number;
  local: Vec3;
  /** Footprint radius and press depth (m). */
  radius: number;
  depth: number;
}

export interface Mark {
  bone: number;
  local: Vec3;
  radius: number;
  pale: number;
  pink: number;
}

/** Imprints recorded per grid step; `marks(t)` combines the window ending at t. */
export class PressureHistory {
  private readonly steps = new Map<number, Imprint[]>();

  clear(): void {
    this.steps.clear();
  }

  /** Records the imprints at scene time t (its grid step; the latest record of a step wins). */
  record(t: number, imprints: readonly Imprint[]): void {
    const n = Math.round(Math.max(0, t) * PRESSURE_RATE);
    this.steps.set(n, [...imprints]);
    const keep = PRESSURE_WINDOW * PRESSURE_RATE + 2;
    for (const k of this.steps.keys()) if (k < n - keep || k > n + 2) this.steps.delete(k);
  }

  /** The strongest marks at time t from the recorded window. */
  marks(t: number): Mark[] {
    const n = Math.round(Math.max(0, t) * PRESSURE_RATE);
    const span = PRESSURE_WINDOW * PRESSURE_RATE;
    const byKey = new Map<string, { last: number; first: number; imprint: Imprint; deepest: number }>();
    for (let i = n - span; i <= n; i++) {
      const list = this.steps.get(i);
      if (!list) continue;
      for (const imp of list) {
        const seen = byKey.get(imp.key);
        // A gap in the record ends a press: the next press starts over.
        if (!seen || i - seen.last > 1) byKey.set(imp.key, { last: i, first: i, imprint: imp, deepest: imp.depth });
        else {
          seen.last = i;
          seen.imprint = imp;
          seen.deepest = Math.max(seen.deepest, imp.depth);
        }
      }
    }
    const out: Mark[] = [];
    for (const { last, first, imprint, deepest } of byKey.values()) {
      const pressedFor = (last - first) / PRESSURE_RATE;
      if (last === n) {
        out.push({ bone: imprint.bone, local: imprint.local, radius: imprint.radius, pale: paleWhilePressed(pressedFor, imprint.depth), pink: 0 });
        continue;
      }
      const tint = afterRelease((n - last) / PRESSURE_RATE, pressedFor, deepest);
      if (tint.pale + tint.pink > 0.01) out.push({ bone: imprint.bone, local: imprint.local, radius: imprint.radius, ...tint });
    }
    return out.sort((a, b) => b.pale + b.pink - (a.pale + a.pink)).slice(0, MAX_MARKS);
  }
}
