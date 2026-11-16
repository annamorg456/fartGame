// Three.js runtime of the lingering wisp (P5, SPEC §22.4d; no React): one instanced draw of elongated strands. The
// per-particle constants (presets/lingeringWisp.ts `buildWispBuffers`) are in the source's frame and depend only on
// the spec; each frame the live particles get the frame they sit in (`wispFrame`: attached to the source while young,
// released into the world over the second half of their life), so the wisp stays on the hips. Just before drawing,
// `onBeforeRender` sets the close-up density from the rendering camera's distance (deterministic for a camera and t).
// Follow-up #42: self-lit like every effect (it used to shade itself by the strongest light at the wisp).
import {
  BufferAttribute, type Camera, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type ShaderMaterial, type Texture,
  Vector3, Vector4,
} from 'three';
import type { EmitterSpec, Vec3 } from './params.ts';
import { createFrame, type EmitterPath, type PathFrame } from './path.ts';
import {
  buildWispBuffers, curlConstants, WISP_CLOSE_FACTOR, WISP_SOFT_DISTANCE, type WispBuffers, wispBuildMode, wispDensity, wispFrame,
} from './presets/lingeringWisp.ts';
import { aliveRange } from './schedule.ts';
import { baseUniforms, particleMaterial, particleMeshes, setCommon } from './systems.ts';
import { wispTexture } from './textures/wisp.ts';
import { WISP_FRAGMENT, WISP_VERTEX } from './wispShaders.ts';

const STATIC: ReadonlyArray<[keyof Omit<WispBuffers, 'count'>, string, number]> = [
  ['spawn', 'aSpawn', 1], ['life', 'aLife', 1], ['origin', 'aOrigin', 3], ['velocity', 'aVelocity', 3],
  ['size', 'aSize', 2], ['look', 'aLook', 2], ['phase', 'aPhase', 3], ['env', 'aEnv', 1],
];

/** The rebuild-relevant part of a wisp spec (the buffers do not depend on the path: they are in the source's frame). */
export function wispBufferKey(spec: EmitterSpec): string {
  const p = spec.params;
  return JSON.stringify([p.count, p.lifetimeMin, p.lifetimeMax, p.sizeStart, p.sizeEnd, p.sizeJitter, p.speed, p.speedJitter,
    p.cone, p.spread, p.direction, spec.mode, spec.start, spec.seed, spec.sizeScale]);
}

const lp = new Vector3();

const frame: PathFrame = createFrame();

/** The lingering wisp: up to the close-up count of strands, one instanced draw. */
export class WispSystem {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private buffers: WispBuffers | null = null;
  private framePos = new Float32Array(0);
  private frameQuat = new Float32Array(0);
  private capacity = -1;
  private key = '';
  private readonly source = new Vector3();
  private density = 1;

  constructor() {
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.geometry.instanceCount = 0;
    this.material = particleMaterial(WISP_VERTEX, WISP_FRAGMENT, {
      ...baseUniforms(), uAtlas: { value: wispTexture() as Texture }, uSoftDistance: { value: WISP_SOFT_DISTANCE },
      uDrag: { value: 0 }, uGravity: { value: 0 }, uTurbulence: { value: 0 }, uTurbulenceFreq: { value: 0 },
      uCurl: { value: new Vector4() }, uDensity: { value: 1 }, uAlphaComp: { value: 1 }, uSizeComp: { value: 1 },
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.raycast = () => undefined;
    this.mesh.onBeforeRender = (_renderer, _scene, camera: Camera) => this.beforeRender(camera);
    particleMeshes.add(this.mesh);
  }

  /** Particles drawn now (an estimate of the live ones at this density, for the budget). */
  drawn = 0;

  /**
   * Rebuilds the buffers when the spec changed, places every live particle in its frame (the path at t − its release
   * lag, `now` = the source's live frame), and sets the uniforms for scene time t. Returns the particles drawn.
   */
  update(spec: EmitterSpec, path: EmitterPath, now: PathFrame, t: number, tint: Vec3, cap = Infinity): number {
    const key = wispBufferKey(spec);
    if (key !== this.key || !this.buffers) {
      this.key = key;
      this.buffers = buildWispBuffers(spec, this.buffers ?? undefined);
      this.upload();
      (this.material.uniforms.uCurl?.value as Vector4).set(...curlConstants(spec.seed));
    }
    const b = this.buffers;
    const { mode } = wispBuildMode(spec.mode, spec.params.count);
    const range = aliveRange(mode, spec.start, b.count, spec.params.lifetimeMax, t);
    if (range) {
      for (let i = range[0]; i <= range[1]; i++) {
        const a = t - (b.spawn[i] ?? 0);
        const life = b.life[i] ?? 1;
        if (a < 0 || a >= life) continue;
        wispFrame(path, now, t, a, life, frame);
        this.framePos.set(frame.position, i * 3);
        this.frameQuat.set(frame.quaternion, i * 4);
      }
      (this.geometry.getAttribute('aFramePos') as InstancedBufferAttribute).needsUpdate = true;
      (this.geometry.getAttribute('aFrameQuat') as InstancedBufferAttribute).needsUpdate = true;
    }
    this.source.set(now.position[0], now.position[1], now.position[2]);
    this.geometry.instanceCount = Math.min(b.count, Math.max(0, Math.floor(cap * WISP_CLOSE_FACTOR)));
    setCommon(this.material, spec, t, tint);
    const u = this.material.uniforms;
    if (u.uDrag) u.uDrag.value = spec.params.drag;
    if (u.uGravity) u.uGravity.value = spec.params.gravity;
    if (u.uTurbulence) u.uTurbulence.value = spec.params.turbulence;
    if (u.uTurbulenceFreq) u.uTurbulenceFreq.value = spec.params.turbulenceFreq;
    this.drawn = range ? Math.ceil((range[1] - range[0] + 1) * this.density) : 0;
    return this.drawn;
  }

  private beforeRender(camera: Camera): void {
    const u = this.material.uniforms;
    camera.getWorldPosition(lp);
    this.density = wispDensity(lp.distanceTo(this.source));
    const sparse = (1 - this.density) * 1.5;
    if (u.uDensity) u.uDensity.value = this.density;
    if (u.uAlphaComp) u.uAlphaComp.value = 1 + 0.4 * sparse;
    if (u.uSizeComp) u.uSizeComp.value = 1 + 0.5 * sparse;
    this.material.uniformsNeedUpdate = true;
  }

  private upload(): void {
    const b = this.buffers;
    if (!b) return;
    const grow = b.spawn.length !== this.capacity;
    if (grow) {
      this.framePos = new Float32Array(b.spawn.length * 3);
      this.frameQuat = new Float32Array(b.spawn.length * 4);
      for (let i = 0; i < b.spawn.length; i++) this.frameQuat[i * 4 + 3] = 1;
      this.geometry.setAttribute('aFramePos', new InstancedBufferAttribute(this.framePos, 3));
      this.geometry.setAttribute('aFrameQuat', new InstancedBufferAttribute(this.frameQuat, 4));
    }
    for (const [field, name, size] of STATIC) {
      if (grow) this.geometry.setAttribute(name, new InstancedBufferAttribute(b[field], size));
      else (this.geometry.getAttribute(name) as InstancedBufferAttribute).needsUpdate = true;
    }
    this.capacity = b.spawn.length;
  }

  dispose(): void {
    particleMeshes.delete(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }
}
