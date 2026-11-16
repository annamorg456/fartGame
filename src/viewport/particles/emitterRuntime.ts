// The runtime of one emitter in the viewport (SPEC §22.1): its effect meshes (puffs or stink lines, in world space at
// the scene root) and, for moving emitters, the 30 Hz path recorded from the posed scene. Used by placed emitters
// (EmitterView) and by the live "Fart" previews (TransientEmitters).
import { Group } from 'three';
import type { EmitterSpec, Vec3 } from '../../particles/params.ts';
import { copyFrame, createFrame, type EmitterPath, type PathFrame, PathRecorder, PATH_HZ } from '../../particles/path.ts';
import { isActive, lastSpawn, particleCount } from '../../particles/schedule.ts';
import { wispBuildMode } from '../../particles/presets/lingeringWisp.ts';
import { type ConfineSource, PuffSystem, StinkLineSystem } from '../../particles/systems.ts';
import { WispSystem } from '../../particles/wispSystem.ts';

type System = PuffSystem | StinkLineSystem | WispSystem;

/** Writes the emitter's current world frame; false when it is not available (e.g. the character is still loading). */
export type FrameSource = (out: PathFrame) => boolean;

export interface UpdateOptions {
  t: number;
  tint: Vec3;
  visible: boolean;
  /** The emitter's frame now (recorded on the 30 Hz grid while the emission window plays). */
  frame: FrameSource;
  /** A pure path (world emitters) and its cache key; without it the recorded path is used. */
  path?: { path: EmitterPath; key: string };
  /** Particles allowed by the total budget. */
  cap: number;
  /** P4: false for a repulsor's own particles (the air freshener's mist); default true. */
  repulsed?: boolean;
  /** BL3: trapped under a blanket (its volume, and seconds since the release or negative); stink lines hide there. */
  confine?: { source: ConfineSource; released: number; fillTime?: number | undefined } | null;
}

const now = createFrame();

export class EmitterRuntime {
  /** Holds the effect meshes; mount it at the scene root (particles are in world space). */
  readonly group = new Group();
  private puffs: PuffSystem | null = null;
  private lines: StinkLineSystem | null = null;
  private wisp: WispSystem | null = null;
  private readonly recorder = new PathRecorder();
  private keys: readonly unknown[] = [];

  /** Forgets the recorded path when any key changed (identity): the character's pose, tracks or the attachment. */
  invalidate(keys: readonly unknown[]): void {
    if (keys.length !== this.keys.length || keys.some((k, i) => k !== this.keys[i])) {
      this.keys = keys;
      this.recorder.clear();
    }
  }

  /** Draws the emitter at scene time t; returns the particles drawn. */
  update(spec: EmitterSpec, o: UpdateOptions): number {
    // HAIR1: wind emitters blow hair and draw nothing.
    if (spec.params.effect === 'wind') {
      this.puffs = this.drop(this.puffs);
      this.lines = this.drop(this.lines);
      this.wisp = this.drop(this.wisp);
      return 0;
    }
    if (spec.params.effect === 'wisp') return this.updateWisp(spec, o);
    this.wisp = this.drop(this.wisp);
    const lines = spec.params.effect === 'stinkLines';
    const active = o.visible && isActive(spec.params, spec.mode, spec.start, o.t);
    const has = o.frame(now);
    if (lines) {
      this.puffs = this.drop(this.puffs);
      this.lines ??= this.add(new StinkLineSystem());
      this.lines.mesh.visible = active && has && !o.confine;
      if (active && has && !o.confine) this.lines.update(spec, now.position, o.t, o.tint);
      return 0;
    }
    this.lines = this.drop(this.lines);
    this.puffs ??= this.add(new PuffSystem());
    this.puffs.repulsed = o.repulsed ?? true;
    this.puffs.confine(o.confine?.source ?? null, o.confine?.released ?? -1, o.confine?.fillTime);
    this.puffs.mesh.visible = active;
    if (!active) return 0;
    let path = o.path;
    if (!path) {
      // Record inside the emission window (one grid step of margin each side).
      const end = lastSpawn(spec.mode, spec.start, particleCount(spec.params, spec.mode), spec.seed);
      if (has && o.t >= spec.start - 1 / PATH_HZ && o.t <= end + 1 / PATH_HZ) this.recorder.record(o.t, now);
      const fallback = copyFrame(now, createFrame());
      const recorder = this.recorder;
      path = {
        path: (ts, out) => (recorder.at(ts, out) ? out : copyFrame(fallback, out)),
        key: `rec:${recorder.version}:${recorder.size > 0 ? '' : fallback.position.join(',')}`,
      };
    }
    this.puffs.update(spec, path.path, path.key, o.t, o.tint, o.cap);
    return this.puffs.count;
  }

  /**
   * P5: the lingering wisp. Its particles sit in the source's frame until they are released, so the path is recorded
   * over the whole window (not only while spawning). Trapped under a blanket it does not draw (no wisp through the cloth).
   */
  private updateWisp(spec: EmitterSpec, o: UpdateOptions): number {
    this.puffs = this.drop(this.puffs);
    this.lines = this.drop(this.lines);
    this.wisp ??= this.add(new WispSystem());
    const build = wispBuildMode(spec.mode, spec.params.count);
    const has = o.frame(now);
    const active = o.visible && has && !o.confine && isActive({ ...spec.params, count: build.count }, build.mode, spec.start, o.t);
    this.wisp.mesh.visible = active;
    if (!active) return 0;
    let path = o.path;
    if (!path) {
      this.recorder.record(o.t, now);
      const fallback = copyFrame(now, createFrame());
      const recorder = this.recorder;
      path = { path: (ts, out) => (recorder.at(ts, out) ? out : copyFrame(fallback, out)), key: '' };
    }
    return this.wisp.update(spec, path.path, now, o.t, o.tint, o.cap);
  }

  dispose(): void {
    this.puffs = this.drop(this.puffs);
    this.lines = this.drop(this.lines);
    this.wisp = this.drop(this.wisp);
  }

  private add<T extends System>(system: T): T {
    this.group.add(system.mesh);
    return system;
  }

  private drop(system: System | null): null {
    if (system) {
      this.group.remove(system.mesh);
      system.dispose();
    }
    return null;
  }
}

/** Particles drawn per emitter this frame (SPEC §22.1 total budget: 15,000). */
export const particleBudget = {
  counts: new Map<string, number>(),
  /** What emitter `id` may draw given the others. */
  capFor(id: string, total: number): number {
    let used = 0;
    for (const [other, n] of this.counts) if (other !== id) used += n;
    return Math.max(0, total - used);
  },
  report(id: string, count: number): void {
    if (count > 0) this.counts.set(id, count);
    else this.counts.delete(id);
  },
  get total(): number {
    let n = 0;
    for (const v of this.counts.values()) n += v;
    return n;
  },
};
