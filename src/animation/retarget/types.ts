// Plain-data skeleton and clip types for retargeting (no three.js objects, so they serialize and test easily).

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // x, y, z, w

export interface RestBone {
  name: string;
  parent: string | null;
  /** Local rest transform relative to the parent bone (or to the skeleton root space for roots). */
  position: Vec3;
  quaternion: Quat;
  scale: Vec3;
}

/** Bones ordered parents-first. `rootMatrix` places the skeleton's root space in world space (column-major 4×4). */
export interface SkeletonDef {
  bones: RestBone[];
  rootMatrix?: number[];
}

export interface BoneTrack {
  /** frames × 4 local rotations (x, y, z, w). Missing = rest rotation every frame. */
  rotations?: Float32Array;
  /** frames × 3 local positions. Missing = rest position every frame. */
  positions?: Float32Array;
}

export interface ClipData {
  name: string;
  fps: number;
  frames: number;
  tracks: Record<string, BoneTrack>;
}

/** Source bone name → target bone name. */
export type BoneMap = Record<string, string>;
