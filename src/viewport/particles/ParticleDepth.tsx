// Soft particles (SPEC §22.1): a half-resolution depth prepass of the scene without the particles, rendered right
// before the post stack while any particle mesh is visible. The particle shaders fade where a quad comes within 15 cm
// of it, so clouds touching the couch or a wall fade softly instead of cutting a hard line. Shadow maps are not
// re-rendered for the prepass. No cost while no particles show. See-through glass (thin or cheap, glass.ts) is left out
// of the prepass, so smoke behind a glass panel stays visible (§37.3).
// PERF3 (SPEC §45.3): the profile's `particleDepth`. 'exact' (renders, Final) is the prepass above. 'editor' runs only
// while a cloud's bounds are on screen, reads the composer's stable depth (the previous frame's scene depth, free)
// while the camera has not moved, and otherwise draws the prepass at particleDepthScale with the shadow casters only
// (no helpers, glass, backdrops or overlays). Look-through scissors the prepass to the camera frame (frameScissor.ts).
import { useEffect, useMemo } from 'react';
import {
  type Camera, DepthTexture, Frustum, Matrix4, MeshBasicMaterial, type Mesh, type Object3D, PerspectiveCamera, type Scene,
  type Texture, UnsignedIntType, Vector2, type WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { seeThroughGlass } from '../../character/materials/glass.ts';
import { withCages } from '../../character/subdiv/deformPass.ts';
import { particleBoundsOf, particleDepth, particleMeshes } from '../../particles/systems.ts';
import type { QualityProfile } from '../../quality/index.ts';
import { currentQualitySettings } from '../lighting/quality.ts';
import { offlineFrame } from '../offline/renderState.ts';
import { frameScissor } from '../postfx/frameScissor.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { gpuTimer } from '../perf/gpuTimer.ts';
import { particleDepthStats } from './depthStats.ts';
import { measureSteps } from '../frames/measureSteps.ts';

const size = new Vector2();
const frustum = new Frustum();
const viewProjection = new Matrix4();
const shown: Mesh[] = [];
const hidden: Object3D[] = [];
/** The camera of the last frame (the composer's depth is a frame old: only valid while the camera holds still). */
const lastView = new Matrix4();
const lastProjection = new Matrix4();
let lastFrame = -1;
let frameCount = 0;


/** The particle meshes to fade this frame (editor: only clouds whose bounds are on screen). */
function shownParticles(camera: Camera, onScreenOnly: boolean): Mesh[] {
  shown.length = 0;
  if (onScreenOnly) frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  for (const mesh of particleMeshes) {
    if (!mesh.visible || !mesh.parent) continue;
    const bounds = onScreenOnly ? particleBoundsOf(mesh) : null;
    if (bounds && !frustum.intersectsSphere(bounds)) continue;
    shown.push(mesh);
  }
  return shown;
}

/** The composer's stable depth texture (postprocessing blits the scene depth into it after the render pass). */
function composerDepth(): Texture | null {
  const composer = offlineFrame.composer as (typeof offlineFrame.composer & { stableDepthTexture?: Texture | null }) | null;
  return composer?.stableDepthTexture ?? null;
}

/** True when the camera is where it was in the previous frame (and there was one). */
function cameraHeld(camera: Camera): boolean {
  const held = lastFrame === frameCount - 1 && lastView.equals(camera.matrixWorld) && lastProjection.equals(camera.projectionMatrix);
  lastView.copy(camera.matrixWorld);
  lastProjection.copy(camera.projectionMatrix);
  lastFrame = frameCount;
  return held;
}

/** Hides every drawn object that casts no shadow (helpers, glass, backdrops, overlays); restored by showHidden(). */
function hideNonCasters(scene: Scene): void {
  scene.traverseVisible((object) => {
    const drawable = object as Object3D & { isMesh?: boolean; isLine?: boolean; isPoints?: boolean; isSprite?: boolean };
    if ((drawable.isMesh || drawable.isLine || drawable.isPoints || drawable.isSprite) && !object.castShadow) hidden.push(object);
  });
  for (const object of hidden) object.visible = false;
}

function showHidden(): void {
  for (const object of hidden) object.visible = true;
  hidden.length = 0;
}

function setUniforms(depth: Texture | null, camera: PerspectiveCamera): void {
  particleDepth.uDepth.value = depth;
  particleDepth.uResolution.value.copy(size);
  particleDepth.uNear.value = camera.near;
  particleDepth.uFar.value = camera.far;
  particleDepth.uSoft.value = 1;
}

interface PrepassParts {
  gl: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  target: WebGLRenderTarget;
  material: MeshBasicMaterial;
}

/** The depth prepass: the scene without particles and see-through glass (editor: casters only) into the target. */
function prepass({ gl, scene, camera, target, material }: PrepassParts, profile: QualityProfile, castersOnly: boolean): void {
  const scale = profile.particleDepth === 'editor' ? profile.particleDepthScale : 0.5;
  const w = Math.max(1, Math.ceil(size.x * scale));
  const h = Math.max(1, Math.ceil(size.y * scale));
  if (target.width !== w || target.height !== h) target.setSize(w, h);
  for (const mesh of shown) mesh.visible = false;
  const glass: Mesh[] = [];
  for (const mesh of seeThroughGlass) {
    if (!mesh.parent) seeThroughGlass.delete(mesh);
    else if (mesh.visible) glass.push(mesh);
  }
  for (const mesh of glass) mesh.visible = false;
  if (castersOnly) hideNonCasters(scene);
  const override = scene.overrideMaterial;
  const background = scene.background;
  const autoUpdate = gl.shadowMap.autoUpdate;
  const needsUpdate = gl.shadowMap.needsUpdate;
  const previous = gl.getRenderTarget();
  scene.overrideMaterial = material;
  scene.background = null;
  gl.shadowMap.autoUpdate = false;
  gl.shadowMap.needsUpdate = false;
  gl.setRenderTarget(target);
  gl.clear(true, true, false);
  const scissor = profile.frameScissor ? frameScissor.applyTo(target) : false;
  if (scissor) gl.setRenderTarget(target);
  // SMOOTH1: the override material cannot read the subdivision passes, so smoothed characters draw their cages.
  gpuTimer.push('particle depth');
  try {
    withCages(() => gl.render(scene, camera));
  } finally {
    gpuTimer.pop();
    if (scissor) frameScissor.release(target);
    gl.setRenderTarget(previous);
    gl.shadowMap.autoUpdate = autoUpdate;
    gl.shadowMap.needsUpdate = needsUpdate;
    scene.overrideMaterial = override;
    scene.background = background;
    showHidden();
    for (const mesh of shown) mesh.visible = true;
    for (const mesh of glass) mesh.visible = true;
  }
}

export function ParticleDepth() {
  const target = useMemo(() => {
    const rt = new WebGLRenderTarget(2, 2, { depthBuffer: true });
    rt.depthTexture = new DepthTexture(2, 2, UnsignedIntType);
    return rt;
  }, []);
  const material = useMemo(() => new MeshBasicMaterial({ colorWrite: false }), []);
  useEffect(() => () => {
    target.depthTexture?.dispose();
    target.dispose();
    material.dispose();
    particleDepth.uSoft.value = 0;
    particleDepth.uDepth.value = null;
  }, [target, material]);

  useTimedFrame('particle depth', ({ gl, scene, camera }) => {
    // PERF6: nothing is drawn in the cloth sampler's measure steps.
    if (measureSteps.active) return;
    frameCount++;
    const profile = currentQualitySettings();
    const editor = profile.particleDepth === 'editor';
    // The controls move the camera before this; its world matrix updates only when the scene renders.
    if (editor) camera.updateMatrixWorld();
    if (!(camera instanceof PerspectiveCamera) || shownParticles(camera, editor).length === 0) {
      particleDepth.uSoft.value = 0;
      particleDepthStats.source = 'off';
      return;
    }
    gl.getDrawingBufferSize(size);
    const held = cameraHeld(camera);
    const stable = editor ? composerDepth() : null;
    if (stable && held) {
      setUniforms(stable, camera);
      particleDepthStats.source = 'composer';
      return;
    }
    prepass({ gl, scene, camera, target, material }, profile, editor);
    setUniforms(target.depthTexture, camera);
    particleDepthStats.source = editor ? 'casters' : 'prepass';
  }, 0.9);

  return null;
}
