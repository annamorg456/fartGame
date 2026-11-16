// PERF11 (SPEC §45.11): the viewport's side of memory and hitches. (1) The stage compiler for staged garment and hair
// swaps (src/character/staging.ts): `compileAsync` of the new meshes with the scene's lights and camera, with a
// render target bound while the post stack is mounted (the main pass draws into the composer's buffer: linear output,
// no tone mapping, so the same program variant), then their textures upload one per task. (2) Asset eviction
// (src/assets/eviction.ts): every few seconds, when the browser is idle and nothing renders, loads or stages, a sweep
// marks what the scene and the document use and disposes the rest after a while.
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { type Material, type Object3D, type Texture, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { collectTextures, referencedStrings, sceneUse, sweepAssets } from '../../assets/eviction.ts';
import { loadTracker } from '../../assets/loadTracker.ts';
import { setStageCompiler, stagingStats } from '../../character/staging.ts';
import { docs } from '../../document/store.ts';
import type { SceneDoc } from '../../document/types.ts';
import { isRenderSession } from '../../quality/index.ts';
import { useSceneLoading } from '../loading/sceneLoading.ts';
import { offlineFrame } from '../offline/renderState.ts';

const SWEEP_EVERY_MS = 5_000;

const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

type Uniforms = Record<string, { value: unknown } | undefined>;

function texturesUnder(root: Object3D, compiled: (material: Material) => Uniforms | undefined): Texture[] {
  const out = new Set<Texture>();
  root.traverse((node) => {
    const material = (node as Object3D & { material?: Material | Material[] }).material;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) {
      collectTextures(m, out);
      for (const u of Object.values(compiled(m) ?? {})) {
        const v = u?.value;
        if (v && typeof v === 'object' && (v as Texture).isTexture) out.add(v as Texture);
      }
    }
  });
  return [...out];
}

/** Shader patches keep their textures in the uniforms the renderer compiled a material with, not on the material. */
const compiledUniforms = (gl: WebGLRenderer) => (material: Material): Uniforms | undefined =>
  (gl.properties.get(material) as { uniforms?: Uniforms }).uniforms;

let referenced: { doc: SceneDoc; ids: Set<string> } | null = null;
function referencedIds(doc: SceneDoc): Set<string> {
  if (referenced?.doc !== doc) referenced = { doc, ids: referencedStrings(doc) };
  return referenced.ids;
}

export function MemorySetup() {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const target = new WebGLRenderTarget(1, 1);
    const uninstall = setStageCompiler(async (root) => {
      const { gl, scene, camera } = get();
      const previous = gl.getRenderTarget();
      gl.setRenderTarget(offlineFrame.composer ? target : null);
      let compiling: Promise<unknown>;
      try {
        compiling = gl.compileAsync(root, camera, scene);
      } finally {
        gl.setRenderTarget(previous);
      }
      await compiling;
      for (const texture of texturesUnder(root, compiledUniforms(gl))) {
        gl.initTexture(texture);
        await nextTask();
      }
    });

    let idle = 0;
    const sweep = (): void => {
      if (isRenderSession() || loadTracker.inFlight > 0 || stagingStats.pending > 0 || useSceneLoading.getState().visible) return;
      const { scene, gl } = get();
      sweepAssets({ use: sceneUse([scene], compiledUniforms(gl)), referenced: referencedIds(docs.store.getState().doc) });
    };
    const timer = window.setInterval(() => {
      if ('requestIdleCallback' in window) idle = window.requestIdleCallback(sweep, { timeout: 2000 });
      else sweep();
    }, SWEEP_EVERY_MS);
    return () => {
      uninstall();
      window.clearInterval(timer);
      if (idle && 'cancelIdleCallback' in window) window.cancelIdleCallback(idle);
      target.dispose();
    };
  }, [get]);
  return null;
}
