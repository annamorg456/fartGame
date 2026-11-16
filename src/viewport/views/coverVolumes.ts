// The space under each blanket (SPEC §38.2, BL3), shared by the trapped farts' particle materials: the bed's world
// matrix (both ways), the capsule heightfield as a float data texture, the covered box and the leak. BlanketView fills
// it every frame after shaping the cloth; the emitters copy it into their uniforms (rendering happens after every frame
// callback, so the order of the callbacks does not matter). three.js only, no React.
import { DataTexture, FloatType, Matrix4, NearestFilter, RedFormat, Vector2, Vector3, Vector4 } from 'three';
import type { Heightfield } from '../../blanket/heightfield.ts';
import type { BedSupport } from '../../blanket/model.ts';
import { coverEdgeZ } from '../../blanket/trappedGas.ts';
import type { Id } from '../../document/types.ts';

export interface CoverVolume {
  bedFromWorld: Matrix4;
  worldFromBed: Matrix4;
  texture: DataTexture | null;
  fieldRect: Vector4;
  fieldSize: Vector2;
  fieldOn: number;
  /** minX, maxX, minZ (cover edge), maxZ (foot). */
  box: Vector4;
  /** top, thickness, leak. */
  info: Vector3;
  /** False until a blanket view published it. */
  ready: boolean;
}

const volumes = new Map<Id, CoverVolume>();
const fields = new WeakMap<CoverVolume, { data: Float32Array; version: number }>();
/** PERF6: when a trapped fart last read a blanket's volume (ms; the editor's baked cloth skips an unread field). */
const reads = new Map<Id, number>();

/** The shared volume of a blanket (created empty on first use), for the particles that read it. */
export function coverVolume(id: Id): CoverVolume {
  reads.set(id, performance.now());
  return volumeOf(id);
}

/** PERF6: a trapped fart read this blanket's volume within the last `ms`. */
export function coverVolumeRead(id: Id, ms: number): boolean {
  const at = reads.get(id);
  return at !== undefined && performance.now() - at <= ms;
}

function volumeOf(id: Id): CoverVolume {
  let v = volumes.get(id);
  if (!v) {
    v = {
      bedFromWorld: new Matrix4(), worldFromBed: new Matrix4(), texture: null, fieldRect: new Vector4(0, 0, 1, 1),
      fieldSize: new Vector2(1, 1), fieldOn: 0, box: new Vector4(), info: new Vector3(0, 0.03, 0.1), ready: false,
    };
    volumes.set(id, v);
  }
  return v;
}

/** Publishes a blanket's volume for this frame (bed world matrix, its field, cover and leak). */
export function publishCoverVolume(id: Id, field: Heightfield, bedWorld: Matrix4, support: BedSupport, cover: number, leak: number): void {
  const v = volumeOf(id);
  v.worldFromBed.copy(bedWorld);
  v.bedFromWorld.copy(bedWorld).invert();
  const known = fields.get(v);
  if (!v.texture || !known || known.data !== field.data) {
    v.texture?.dispose();
    const texture = new DataTexture(field.data, field.nx, field.nz, RedFormat, FloatType);
    texture.minFilter = NearestFilter;
    texture.magFilter = NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    v.texture = texture;
    fields.set(v, { data: field.data, version: field.version });
  } else if (known.version !== field.version) {
    v.texture.needsUpdate = true;
    known.version = field.version;
  }
  v.fieldRect.set(field.x0, field.z0, field.dx, field.dz);
  v.fieldSize.set(field.nx, field.nz);
  v.fieldOn = field.any ? 1 : 0;
  const half = support.width / 2;
  const footZ = support.centerZ + support.length / 2;
  v.box.set(-half, half, Math.min(footZ - 0.05, coverEdgeZ(support, cover)), footZ);
  v.info.set(support.top, support.thickness, leak);
  v.ready = true;
}

/** Forgets a blanket's volume (its view unmounted). */
export function dropCoverVolume(id: Id): void {
  volumes.get(id)?.texture?.dispose();
  volumes.delete(id);
  reads.delete(id);
}
