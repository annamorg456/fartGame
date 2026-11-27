// Applies the game's light plan (world/lightPlan.ts) to whatever document is loaded (free roam, a cut scene, a session):
// the period's preset (exposure, environment, backdrop), the sun, a pool of window fills on the windows of the room the
// camera is in, the period's lamps on; every other light unmounted. The set of mounted lights changes only with the
// period (one shader recompile, which the engine's loading screen covers); moving the pool to another room's windows
// only edits the lights' transforms and levels, fading them out and in.
import type { AssetRegistry } from '../../assets/registry.ts';
import type { LightEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { rotationToward } from '../../rooms/lighting/presetsToEntities.ts';
import { fitShadowCamera, LAMP_CANDELA, roomBounds, sunDirection, windowPlanes } from '../../rooms/lighting/resolve.ts';
import type { TimeOfDay } from '../core/contracts.ts';
import { currentDoc, editDoc } from './docEdit.ts';
import { cellAt, PERIOD_LOOKS, pickWindows, type WindowInfo } from './lightPlan.ts';

export type LightQuality = 'high' | 'low';

/** Where a cut scene, a session or a talk scene happens (the window fills go to that room; free roam uses its camera). */
let sceneFocus: { x: number; z: number } | null = null;

export function setSceneFocus(at: { x: number; z: number } | null): void {
  sceneFocus = at;
}

export const currentSceneFocus = (): { x: number; z: number } | null => sceneFocus;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const r3v = (v: Vec3): Vec3 => [r3(v[0]), r3(v[1]), r3(v[2])];

/** Fade time (s) of a window fill moving to another room. */
const FADE = 0.3;

interface PoolSlot {
  id: string;
  window: number | null;
  /** 0–1: the fade level. */
  level: number;
  /** The window it is fading out from, to move to `window` once dark. */
  next: number | null;
}

export class HouseLights {
  private period: TimeOfDay | null = null;
  private quality: LightQuality = 'high';
  private docRef: SceneDoc | null = null;
  private pool: PoolSlot[] = [];
  private windows: Array<WindowInfo & { lookAt: Vec3; width: number; height: number }> = [];
  private cells: Array<{ id: string; rect: readonly number[] }> = [];
  private editT = 0;

  constructor(private readonly registry: AssetRegistry) {}

  /** The quality level (low: one window fill fewer). Re-applies on the next frame. */
  setQuality(q: LightQuality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.period = null;
  }

  /** Forces a full re-apply (a new document was loaded). */
  reset(): void {
    this.period = null;
    this.docRef = null;
  }

  /** One frame: the period's set when it (or the document) changed, then the pool following the camera. */
  frame(dt: number, period: TimeOfDay, camera: { x: number; z: number }): void {
    const doc = currentDoc();
    if (!doc.room || !doc.lighting.presetLights) return;
    const fresh = doc !== this.docRef && (this.docRef === null || doc.room !== this.docRef.room || this.lightIds(doc) !== this.lightIds(this.docRef));
    if (period !== this.period || fresh) this.applySet(period);
    this.docRef = currentDoc();
    this.followCamera(dt, camera);
  }

  private lightIds(doc: SceneDoc): string {
    return doc.order.filter((id) => doc.entities[id]?.kind === 'light').join(',');
  }

  private applySet(period: TimeOfDay): void {
    const doc = currentDoc();
    const room = doc.room ? this.registry.get(doc.room.assetId)?.room : undefined;
    if (!room) return;
    const look = PERIOD_LOOKS[period];
    this.period = period;
    this.cells = (room.cells ?? []).map((c) => ({ id: c.id, rect: c.rect }));
    this.windows = windowPlanes(room).map((p, index) => ({
      index, cell: p.cell ?? '', position: p.position, lookAt: p.lookAt, width: p.width, height: p.height,
    }));
    const count = Math.max(1, look.windows - (this.quality === 'low' ? 1 : 0));
    const lamps = new Set(look.lamps);
    const pool: PoolSlot[] = [];
    editDoc((d) => {
      d.lighting.presetId = look.presetId;
      for (const id of d.order) {
        const e = d.entities[id];
        if (e?.kind !== 'light') continue;
        if (e.presetSlot === 'sun') {
          if (!look.sun) {
            e.visible = false;
            continue;
          }
          const fit = fitShadowCamera(sunDirection(look.sun.dirDeg[0], look.sun.dirDeg[1]), roomBounds(room));
          e.visible = true;
          e.on = true;
          e.intensity = look.sun.intensity;
          e.color = { mode: 'kelvin', kelvin: look.sun.kelvin };
          e.transform.position = r3v(fit.position);
          e.transform.rotationDeg = rotationToward(fit.position, fit.target);
        } else if (e.presetSlot === 'window') {
          const keep = pool.length < count;
          e.visible = keep;
          if (keep) {
            e.color = { mode: 'kelvin', kelvin: look.window.kelvin };
            e.intensity = 0;
            pool.push({ id: e.id, window: null, level: 0, next: null });
          }
        } else if (e.presetSlot === 'lamp' && e.practical) {
          const prop = d.entities[e.practical.propId];
          const on = !!prop && lamps.has(prop.name);
          e.visible = on;
          e.on = on;
          if (on && prop?.kind === 'prop') {
            const lamp = this.registry.get(prop.assetId)?.light;
            if (lamp) e.intensity = r3(lamp.intensity * LAMP_CANDELA * look.lampScale);
          }
        } else if (e.presetSlot === 'key') e.visible = false;
      }
    });
    this.pool = pool;
  }

  private followCamera(dt: number, camera: { x: number; z: number }): void {
    if (!this.pool.length || !this.period) return;
    const want = pickWindows(this.windows, cellAt(this.cells, camera.x, camera.z), camera, this.pool.length);
    // Slots keep a wanted window they already show; the others take the remaining wanted windows.
    const free = want.filter((w) => !this.pool.some((s) => s.window === w && s.next === null));
    for (const s of this.pool) {
      if (s.window !== null && want.includes(s.window) && s.next === null) continue;
      if (s.next !== null && want.includes(s.next)) continue;
      s.next = free.shift() ?? null;
    }
    let dirty = false;
    for (const s of this.pool) {
      if (s.next !== null || s.window === null) {
        s.level = Math.max(0, s.level - dt / FADE);
        if (s.level === 0) {
          s.window = s.next ?? s.window;
          s.next = null;
        }
        dirty = true;
      } else if (s.level < 1) {
        s.level = Math.min(1, s.level + dt / FADE);
        dirty = true;
      }
    }
    // Light edits at most every third of a fade step (each is a document change).
    this.editT += dt;
    if (!dirty || this.editT < 0.05) {
      if (!dirty) this.editT = 0;
      return;
    }
    this.editT = 0;
    const look = PERIOD_LOOKS[this.period];
    editDoc((d) => {
      for (const s of this.pool) {
        const e = d.entities[s.id] as LightEntity | undefined;
        const w = s.window === null ? null : this.windows[s.window];
        if (e?.kind !== 'light' || !w) continue;
        e.transform.position = r3v(w.position);
        e.transform.rotationDeg = rotationToward(w.position, w.lookAt);
        e.size = r3(w.width);
        e.aspect = r3(w.height / w.width);
        e.intensity = r3(look.window.intensity * (look.window.gains[w.cell] ?? 1) * s.level);
      }
    });
  }
}
