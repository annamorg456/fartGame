// One character's spring windows per frame (PERF7, SPEC §45.7): the shared pose ring (poseRing.ts) poses each grid
// time once and writes FLESH1's region anchors (channel 0), HAIR1's chain nodes (channel 1) and QR9's garment chain
// nodes (channel 2); then the windows read
// it. The mode comes from the quality profile: 'exact' fills every missing sample now, 'progressive' takes at most
// PROGRESSIVE_POSES new samples a frame (newest first) and holds the last offsets until the window is complete (the
// result then equals the exact one bit for bit: the same samples, the same math), 'frozen' keeps the last offsets.
// While a clip loads or crossfades, the pose depends on the live fade, so progressive behaves like exact (one frame's
// fade for the whole window, as before). three.js only, no React.
import type { Object3D } from 'three';
import type { HairMotion } from '../hair/HairMotion.ts';
import type { ClothMotion } from '../outfit/ClothMotion.ts';
import { HAIR_WINDOW_STEPS } from '../hair/springs.ts';
import { GRID_KEEP, gridIndex, SOFT_WINDOW_STEPS } from '../softTissue/secondaryMotion.ts';
import { SOFT_ANCHOR_FLOATS, type SoftTissue } from '../softTissue/SoftTissue.ts';
import { GRID_RATE, PoseRing, PROGRESSIVE_POSES, type SpringMode } from './poseRing.ts';
import { springCounters } from './stats.ts';

export interface CharacterSpringsOptions {
  soft: SoftTissue;
  hair: HairMotion;
  cloth: ClothMotion;
  root: Object3D;
  /** Poses the skeleton at another scene time (no look-at, no crossfade advance). */
  poseAt(t: number): void;
  /** No clip loading and no crossfade running. */
  settled(): boolean;
  /** The pose controller's revision (clip swaps, crossfade ends, body). */
  revision(): number;
}

export class CharacterSprings {
  private readonly ring = new PoseRing();
  private readonly sizes = [SOFT_ANCHOR_FLOATS, 0, 0];
  mode: SpringMode = 'exact';
  /** The last sample() left a window holding its old offsets (more frames refine it). */
  pending = false;
  /** New poses of the last sample(). */
  poses = 0;

  constructor(private readonly opts: CharacterSpringsOptions) {}

  private readonly poser = (at: number, channels: readonly Float32Array[]): void => {
    const { soft, hair, cloth, root } = this.opts;
    this.opts.poseAt(at);
    root.updateMatrixWorld(true);
    soft.writeAnchors(channels[0]!);
    hair.writeNodes(channels[1]!);
    cloth.writeNodes(channels[2]!);
  };

  /** Spring offsets of FLESH1 and HAIR1 at scene time t (before the current time is posed). */
  sample(t: number): void {
    this.poses = 0;
    if (this.mode === 'frozen') {
      this.pending = false;
      springCounters.frozen++;
      springCounters.inexact++;
      return;
    }
    const { soft, hair, cloth } = this.opts;
    const ring = this.ring;
    this.sizes[1] = hair.nodeFloats;
    this.sizes[2] = cloth.nodeFloats;
    ring.configure(this.sizes);
    // Both revisions only grow: their sum changes whenever either does.
    ring.invalidate(soft.sampleRevision, hair.sampleRevision + cloth.sampleRevision, this.opts.revision());
    const exact = this.mode === 'exact' || !this.opts.settled();
    ring.beginFrame(this.poser, exact ? Number.POSITIVE_INFINITY : PROGRESSIVE_POSES);
    const fleshDone = soft.sampleFrom(t, ring.channel(0));
    const hairDone = hair.sampleFrom(t, ring.channel(1));
    const clothDone = cloth.sampleFrom(t, ring.channel(2));
    const n = gridIndex(t);
    ring.prune(n - HAIR_WINDOW_STEPS - GRID_KEEP, n + GRID_KEEP);
    this.pending = !(fleshDone && hairDone && clothDone);
    this.poses = ring.poses;
    if (this.pending) springCounters.held++;
    if (this.mode !== 'exact') springCounters.inexact++;
  }

  /**
   * ANQ3 (SPEC §44.6): the mean [y, z] (root space) of the anchors `regions` over the FLESH1 window ending at scene
   * time t, from samples already in the ring (no new poses; between grid points the window is interpolated, the filter
   * being linear). Null in the frozen mode or while the window is incomplete.
   */
  anchorWindow(t: number, regions: readonly number[]): Array<[number, number]> | null {
    if (this.mode === 'frozen' || regions.length === 0) return null;
    const time = Math.max(0, Number.isFinite(t) ? t : 0);
    const n = gridIndex(time);
    const f = time * GRID_RATE - n;
    const read = (i: number): [number, number] | null => {
      const index = Math.max(0, i);
      if (!this.ring.has(index)) return null;
      const rec = this.ring.record(index)?.[0];
      if (!rec) return null;
      let y = 0;
      let z = 0;
      for (const r of regions) {
        y += rec[r * 3 + 1]!;
        z += rec[r * 3 + 2]!;
      }
      return [y / regions.length, z / regions.length];
    };
    const out: Array<[number, number]> = [];
    for (let j = SOFT_WINDOW_STEPS; j >= 0; j--) {
      const a = read(n - j);
      if (!a) return null;
      if (f > 1e-6) {
        const b = read(n + 1 - j);
        if (!b) return null;
        out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      } else {
        out.push(a);
      }
    }
    return out;
  }

  /** Drops every sample (the next sample() starts over). */
  clear(): void {
    this.ring.clear();
  }
}
