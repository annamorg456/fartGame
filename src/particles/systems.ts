// Three.js runtime of the particle effects (SPEC §22.1; no React): one InstancedBufferGeometry of camera-facing quads
// per emitter (one draw call), premultiplied alpha, no depth writes, no CPU sorting; the stink-line ribbons; the
// shared procedural atlas and the soft-particle depth uniforms (filled by the viewport's depth prepass).
import {
  BufferAttribute, CustomBlending, DataTexture, DoubleSide, FloatType, InstancedBufferAttribute, InstancedBufferGeometry,
  LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, OneFactor, OneMinusSrcAlphaFactor, RedFormat, RGBAFormat, ShaderMaterial,
  Sphere, type Texture, Vector2, Vector3, Vector4,
} from 'three';
import { cloudBounds } from './bounds.ts';
import { allocBuffers, buildParticleBuffers, type ParticleBuffers } from './engine.ts';
import { linesAt, ribbonStrip } from './stinkLines.ts';
import { specPalettePair } from './palettes.ts';
import { type EmitterSpec, MAX_STINK_LINES, type Vec3 } from './params.ts';
import type { EmitterPath } from './path.ts';
import { ATLAS_TILES, puffAtlasPixels } from './puffTexture.ts';
import { MAX_REPULSORS, type Repulsor } from './repulsor.ts';
import { LINE_FRAGMENT, LINE_VERTEX, PUFF_FRAGMENT, PUFF_VERTEX } from './shaders.ts';

/** Every live particle mesh: the depth prepass hides them while it renders the scene depth. */
export const particleMeshes = new Set<Mesh>();

/**
 * PERF3: a particle mesh's conservative world bounds (bounds.ts), when its system knows them (puff clouds and stink
 * lines; wisps have none and always count as on screen). The editor's depth prepass only runs for clouds on screen.
 */
export function particleBoundsOf(mesh: Mesh): Sphere | null {
  return (mesh.userData.ssCloudBounds as Sphere | undefined) ?? null;
}

function setBounds(mesh: Mesh, center: readonly [number, number, number] | null, radius: number): void {
  if (!center) {
    delete mesh.userData.ssCloudBounds;
    return;
  }
  const sphere = (mesh.userData.ssCloudBounds as Sphere | undefined) ?? new Sphere();
  sphere.center.set(center[0], center[1], center[2]);
  sphere.radius = radius;
  mesh.userData.ssCloudBounds = sphere;
}
/** Soft particles fade within this distance of the scene depth (SPEC §22.1). */
export const SOFT_DISTANCE = 0.15;

/**
 * Follow-up #43: shared by every particle material: 1 while the frame's style draws effects as drawings (the style swap
 * sets it before the scene render, viewport/style/StyleSwap.tsx), else 0.
 */
export const drawnEffects = { uDrawn: { value: 0 } };

/** Shared by every particle material; the viewport's depth prepass fills them each frame. */
export const particleDepth = {
  uDepth: { value: null as Texture | null },
  uSoft: { value: 0 },
  uResolution: { value: new Vector2(1, 1) },
  uNear: { value: 0.05 },
  uFar: { value: 300 },
  uSoftDistance: { value: SOFT_DISTANCE },
};

/**
 * Shared by every puff material (SPEC §22.5): the active repulsors (xyz center, w radius) and their strengths, filled
 * each frame by the viewport's prank effects before the emitters draw. Unused slots have strength 0.
 */
export const particleRepulsors = {
  uRepulsors: { value: Array.from({ length: MAX_REPULSORS }, () => new Vector4(0, 0, 0, 0)) },
  uRepulsorStrength: { value: new Array<number>(MAX_REPULSORS).fill(0) },
};

/** Writes the repulsors into the shared uniforms (the first MAX_REPULSORS). */
export function setRepulsors(list: readonly Repulsor[]): void {
  const centers = particleRepulsors.uRepulsors.value;
  const strengths = particleRepulsors.uRepulsorStrength.value;
  for (let i = 0; i < MAX_REPULSORS; i++) {
    const r = list[i];
    centers[i]?.set(r?.center[0] ?? 0, r?.center[1] ?? 0, r?.center[2] ?? 0, r?.radius ?? 0);
    strengths[i] = r ? Math.max(0, Math.min(1, r.strength)) : 0;
  }
}

/** BL3 (§38.2): the space under a blanket a trapped fart's particles stay in (viewport/views/coverVolumes.ts). */
export interface ConfineSource {
  bedFromWorld: Matrix4;
  worldFromBed: Matrix4;
  texture: Texture | null;
  fieldRect: Vector4;
  fieldSize: Vector2;
  fieldOn: number;
  box: Vector4;
  info: Vector3;
  /** Containers (SPEC §37.3): the lid's underside above `top` when there is no field. */
  fieldConst?: number;
  /** Containers: the openings the wisps leak out of (xyz bed space, w = 1 when used). */
  leakA?: Vector4;
  leakB?: Vector4;
  /** Follow-up #42: the gas fills the whole box and is cut at its walls (prank boxes). */
  fill?: boolean;
}

let emptyField: DataTexture | null = null;
const noField = (): DataTexture => {
  if (!emptyField) {
    emptyField = new DataTexture(new Float32Array(4), 2, 2, RedFormat, FloatType);
    emptyField.needsUpdate = true;
  }
  return emptyField;
};

function confineUniforms() {
  return {
    uConfine: { value: 0 }, uConfineReleased: { value: -1 }, uBedFromWorld: { value: new Matrix4() }, uWorldFromBed: { value: new Matrix4() },
    uField: { value: noField() as Texture }, uFieldRect: { value: new Vector4(0, 0, 1, 1) }, uFieldSize: { value: new Vector2(2, 2) },
    uFieldOn: { value: 0 }, uCoverBox: { value: new Vector4() }, uCoverInfo: { value: new Vector3() },
    uFieldConst: { value: 0 }, uLeakA: { value: new Vector4() }, uLeakB: { value: new Vector4() }, uConfineFill: { value: 0 },
    uFillTime: { value: 0 },
  };
}

let atlas: DataTexture | null = null;

/** The procedural puff atlas (created once). */
export function puffAtlas(): DataTexture {
  if (atlas) return atlas;
  const tile = 128;
  const size = tile * ATLAS_TILES;
  atlas = new DataTexture(puffAtlasPixels(tile), size, size, RGBAFormat);
  atlas.generateMipmaps = true;
  atlas.minFilter = LinearMipmapLinearFilter;
  atlas.magFilter = LinearFilter;
  atlas.needsUpdate = true;
  return atlas;
}

function paletteUniforms(spec: EmitterSpec): { s0: Vector3[]; s1: Vector3[] } {
  const [a, b] = specPalettePair(spec);
  return { s0: a.stops.map((c) => new Vector3(...c)), s1: b.stops.map((c) => new Vector3(...c)) };
}

export function baseUniforms() {
  return {
    uTime: { value: 0 },
    uStops0: { value: [new Vector3(), new Vector3(), new Vector3()] },
    uStops1: { value: [new Vector3(), new Vector3(), new Vector3()] },
    uOpacity: { value: 1 },
    uFadeIn: { value: 0.1 },
    uFadeOut: { value: 0.5 },
    uTint: { value: new Vector3(1, 1, 1) },
    uAtlas: { value: puffAtlas() as Texture },
    ...particleDepth,
    ...drawnEffects,
  };
}

export function particleMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, depthTest: true, fog: false,
    blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, premultipliedAlpha: true, side: DoubleSide,
  });
}

export function setCommon(material: ShaderMaterial, spec: EmitterSpec, t: number, tint: Vec3): void {
  const u = material.uniforms;
  const stops = paletteUniforms(spec);
  (u.uStops0?.value as Vector3[]).forEach((v, i) => v.copy(stops.s0[i] ?? v));
  (u.uStops1?.value as Vector3[]).forEach((v, i) => v.copy(stops.s1[i] ?? v));
  if (u.uTime) u.uTime.value = t;
  if (u.uOpacity) u.uOpacity.value = spec.params.opacity;
  if (u.uFadeIn) u.uFadeIn.value = spec.params.fadeIn;
  if (u.uFadeOut) u.uFadeOut.value = spec.params.fadeOut;
  // Follow-up #42: the fart's Intensity scales its self-lit color.
  const k = spec.intensity ?? 1;
  (u.uTint?.value as Vector3).set(tint[0] * k, tint[1] * k, tint[2] * k);
}

/** The rebuild-relevant part of a spec (the buffers depend only on it and the path). */
export function bufferKey(spec: EmitterSpec, pathKey: string): string {
  const p = spec.params;
  return JSON.stringify([p.effect, p.count, p.lifetimeMin, p.lifetimeMax, p.sizeStart, p.sizeEnd, p.sizeJitter, p.speed,
    p.speedJitter, p.cone, p.spread, p.spin, p.direction, spec.mode, spec.start, spec.seed, spec.sizeScale, pathKey]);
}

const ATTRIBUTES: ReadonlyArray<[keyof Omit<ParticleBuffers, 'count'>, string, number]> = [
  ['spawn', 'aSpawn', 1], ['life', 'aLife', 1], ['origin', 'aOrigin', 3], ['velocity', 'aVelocity', 3],
  ['size', 'aSize', 2], ['spin', 'aSpin', 2], ['look', 'aLook', 2], ['phase', 'aPhase', 3],
];

/** Puffs (fart effects, the big fog puffs): one instanced draw per emitter. */
export class PuffSystem {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private buffers: ParticleBuffers = allocBuffers(0);
  private capacity = -1;
  private key = '';
  private boundsKey = '';

  constructor() {
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.material = particleMaterial(PUFF_VERTEX, PUFF_FRAGMENT, {
      ...baseUniforms(), uDrag: { value: 0 }, uGravity: { value: 0 }, uTurbulence: { value: 0 }, uTurbulenceFreq: { value: 0 },
      ...particleRepulsors, uRepulse: { value: 1 }, ...confineUniforms(), uFloorOn: { value: 0 }, uFloor: { value: 0 },
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    particleMeshes.add(this.mesh);
    this.mesh.raycast = () => undefined;
  }

  /** P4: false for the repulsor's own particles (the air freshener's mist is not pushed by itself). */
  set repulsed(on: boolean) {
    const u = this.material.uniforms.uRepulse;
    if (u) u.value = on ? 1 : 0;
  }

  /**
   * BL3: confines the particles under a blanket (null = free). `released`: seconds since the trapped gas was let out
   * (negative while it is still trapped); the trapped particles fade away then. `fillTime` (follow-up #64): a filled
   * box's spread time for this fart (absent = FILL_TIME).
   */
  confine(source: ConfineSource | null, released = -1, fillTime?: number): void {
    const u = this.material.uniforms;
    if (!u.uConfine) return;
    u.uConfine.value = source ? 1 : 0;
    if (!source) return;
    (u.uConfineReleased as { value: number }).value = released;
    (u.uBedFromWorld?.value as Matrix4).copy(source.bedFromWorld);
    (u.uWorldFromBed?.value as Matrix4).copy(source.worldFromBed);
    (u.uField as { value: Texture }).value = source.texture ?? noField();
    (u.uFieldRect?.value as Vector4).copy(source.fieldRect);
    (u.uFieldSize?.value as Vector2).copy(source.fieldSize);
    (u.uFieldOn as { value: number }).value = source.texture ? source.fieldOn : 0;
    (u.uCoverBox?.value as Vector4).copy(source.box);
    (u.uCoverInfo?.value as Vector3).copy(source.info);
    (u.uFieldConst as { value: number }).value = source.fieldConst ?? 0;
    (u.uConfineFill as { value: number }).value = source.fill ? 1 : 0;
    if (u.uFillTime) (u.uFillTime as { value: number }).value = fillTime && fillTime > 0 ? fillTime : 0;
    const leakA = u.uLeakA?.value as Vector4;
    const leakB = u.uLeakB?.value as Vector4;
    if (source.leakA) leakA.copy(source.leakA);
    else leakA.set(0, 0, 0, 0);
    if (source.leakB) leakB.copy(source.leakB);
    else leakB.set(0, 0, 0, 0);
  }

  /** Live particles' buffer count (after the budget cap). */
  get count(): number {
    return this.geometry.instanceCount;
  }

  /** Rebuilds the buffers when the spec or path changed, then sets the uniforms for scene time t. */
  update(spec: EmitterSpec, path: EmitterPath, pathKey: string, t: number, tint: Vec3, cap = Infinity): void {
    const key = bufferKey(spec, pathKey);
    if (key !== this.key) {
      this.key = key;
      this.buffers = buildParticleBuffers(spec, path, this.buffers);
      this.upload();
    }
    const boundsKey = `${key}|${spec.params.gravity}|${spec.params.turbulence}`;
    if (boundsKey !== this.boundsKey) {
      this.boundsKey = boundsKey;
      const bounds = cloudBounds(this.buffers, spec.params.gravity, spec.params.turbulence);
      setBounds(this.mesh, bounds?.center ?? null, bounds?.radius ?? 0);
    }
    this.geometry.instanceCount = Math.min(this.buffers.count, Math.max(0, Math.floor(cap)));
    setCommon(this.material, spec, t, tint);
    const u = this.material.uniforms;
    if (u.uDrag) u.uDrag.value = spec.params.drag;
    if (u.uGravity) u.uGravity.value = spec.params.gravity;
    if (u.uTurbulence) u.uTurbulence.value = spec.params.turbulence;
    if (u.uTurbulenceFreq) u.uTurbulenceFreq.value = spec.params.turbulenceFreq;
    // P6: the floor clamp (absent = off).
    if (u.uFloorOn) u.uFloorOn.value = spec.floor === undefined ? 0 : 1;
    if (u.uFloor) u.uFloor.value = spec.floor ?? 0;
  }

  private upload(): void {
    const b = this.buffers;
    const grow = b.spawn.length !== this.capacity;
    for (const [field, name, size] of ATTRIBUTES) {
      if (grow) this.geometry.setAttribute(name, new InstancedBufferAttribute(b[field], size));
      else {
        const attr = this.geometry.getAttribute(name) as InstancedBufferAttribute;
        attr.needsUpdate = true;
      }
    }
    this.capacity = b.spawn.length;
  }

  dispose(): void {
    particleMeshes.delete(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Stink lines: up to MAX_STINK_LINES ribbons, one instanced draw. */
export class StinkLineSystem {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;

  constructor() {
    const strip = ribbonStrip();
    const n = strip.uv.length / 2;
    const position = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      position[i * 3] = strip.uv[i * 2] ?? 0;
      position[i * 3 + 1] = strip.uv[i * 2 + 1] ?? 0;
    }
    this.geometry.setAttribute('position', new BufferAttribute(position, 3));
    this.geometry.setIndex(new BufferAttribute(strip.index, 1));
    this.geometry.setAttribute('aLine', new InstancedBufferAttribute(new Float32Array(Array.from({ length: MAX_STINK_LINES }, (_, i) => i)), 1));
    this.geometry.instanceCount = 0;
    this.material = particleMaterial(LINE_VERTEX, LINE_FRAGMENT, {
      ...baseUniforms(),
      uOrigin: { value: new Vector3() },
      uLineA: { value: Array.from({ length: MAX_STINK_LINES }, () => new Vector4(0, 0, 0, 1)) },
      uLineB: { value: Array.from({ length: MAX_STINK_LINES }, () => new Vector4()) },
      uWidth: { value: 0.02 }, uHeight: { value: 0.4 }, uRise: { value: 0.3 }, uWobble: { value: 0.04 },
      uWobbleFreq: { value: 2 }, uPick: { value: 0 },
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
    particleMeshes.add(this.mesh);
    this.mesh.raycast = () => undefined;
  }

  update(spec: EmitterSpec, origin: Vec3, t: number, tint: Vec3): void {
    const lines = linesAt(spec, t);
    const u = this.material.uniforms;
    const a = u.uLineA?.value as Vector4[];
    const b = u.uLineB?.value as Vector4[];
    lines.forEach((line, i) => {
      const A = a[i];
      const B = b[i];
      if (!A || !B) return;
      A.set(line.offset[0], line.offset[1], line.age, line.period);
      B.set(line.phase, line.opacity, line.visible ? 1 : 0, 0);
    });
    this.geometry.instanceCount = lines.length;
    setCommon(this.material, spec, t, tint);
    const p = spec.params;
    (u.uOrigin?.value as Vector3).set(origin[0], origin[1], origin[2]);
    // PERF3: the lines rise and wobble around their origin (offsets, height and rise within a few meters).
    setBounds(this.mesh, origin, 2 + p.sizeEnd * spec.sizeScale + Math.abs(p.speed) * 2);
    if (u.uWidth) u.uWidth.value = p.sizeStart * spec.sizeScale;
    if (u.uHeight) u.uHeight.value = p.sizeEnd * spec.sizeScale;
    if (u.uRise) u.uRise.value = p.speed;
    if (u.uWobble) u.uWobble.value = p.turbulence * spec.sizeScale;
    if (u.uWobbleFreq) u.uWobbleFreq.value = p.turbulenceFreq;
    if (u.uPick) u.uPick.value = 0;
  }

  dispose(): void {
    particleMeshes.delete(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }
}
