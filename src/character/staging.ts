// Staged swaps (PERF11, SPEC §45.11). A garment or hair style used to compile its shader programs and build its morph
// texture synchronously inside the first frame that drew it (0.2–1.5 s on ANGLE/D3D). Now the new meshes are
// prepared before they swap in, while the old ones stay on screen: their morph targets are packed in small steps
// (morphs/morphTextures.ts) and their programs compile in parallel (`compileAsync`, through the compiler the viewport
// installs: its scene, lights, camera and render target). The staging counts as a load (trackLoad), so the PERF10
// readiness gate never starts a render with the old outfit. No React; without a compiler (tests, thumbnails) only
// the morphs are packed.
import type { BufferGeometry, Object3D } from 'three';
import { trackLoad } from '../assets/loadTracker.ts';
import { prepareMorphs } from './morphs/morphState.ts';

/** Compiles every material under `root` (not in the scene yet) as the viewport would draw it. */
export type StageCompiler = (root: Object3D) => Promise<void>;

let compiler: StageCompiler | null = null;

/** HUD: stagings done, in flight and failed, and how long the last one took. */
export const stagingStats = { staged: 0, pending: 0, lastMs: 0, failed: 0 };

/** The viewport installs its compiler; returns the uninstall function. */
export function setStageCompiler(next: StageCompiler): () => void {
  compiler = next;
  return () => {
    if (compiler === next) compiler = null;
  };
}

function geometriesOf(objects: readonly Object3D[]): Set<BufferGeometry> {
  const out = new Set<BufferGeometry>();
  for (const object of objects) {
    object.traverse((node) => {
      const geometry = (node as Object3D & { geometry?: BufferGeometry }).geometry;
      if (geometry?.isBufferGeometry) out.add(geometry);
    });
  }
  return out;
}

async function run(objects: readonly Object3D[]): Promise<void> {
  const started = performance.now();
  stagingStats.pending++;
  try {
    for (const geometry of geometriesOf(objects)) await prepareMorphs(geometry);
    const compile = compiler;
    if (compile) await Promise.all(objects.map((object) => compile(object)));
    stagingStats.staged++;
  } catch (error: unknown) {
    // A failed compile only means the program compiles when it first draws, as before.
    stagingStats.failed++;
    console.warn('Staged compile failed', error);
  } finally {
    stagingStats.pending--;
    stagingStats.lastMs = performance.now() - started;
  }
}

/** Prepares meshes (and helper objects such as SMOOTH1 passes) before they first draw. Never rejects. */
export function stageObjects(objects: readonly Object3D[]): Promise<void> {
  if (objects.length === 0) return Promise.resolve();
  return trackLoad(run(objects));
}
