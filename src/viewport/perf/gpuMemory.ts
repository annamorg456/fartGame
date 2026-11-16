// GPU memory estimate for the perf HUD (B18, SPEC §15 budget: < 1 GB for a 4-character template). Walks the scene
// once (every couple of seconds, not every frame) and adds up unique geometry buffers (PERF11: morph targets at
// their texture's real size, SMOOTH1 tables included, see src/assets/gpuBytes.ts), unique textures (with a third
// more for mipmaps; compressed data at its real size) and shadow maps; the caller adds the drawing buffer and post
// targets. An estimate, not a reading: WebGL does not report memory.
import { type BufferGeometry, type Material, Mesh, type Object3D, type Texture } from 'three';
import { geometryBytes, textureBytes } from '../../assets/gpuBytes.ts';

export { geometryBytes, textureBytes };

export interface GpuMemoryEstimate {
  geometryBytes: number;
  textureBytes: number;
  shadowBytes: number;
  geometries: number;
  textures: number;
}

function materialTextures(material: Material, out: Set<Texture>): void {
  for (const value of Object.values(material)) {
    if (value && typeof value === 'object' && (value as Texture).isTexture) out.add(value as Texture);
  }
  const uniforms = (material as Material & { uniforms?: Record<string, { value: unknown }> }).uniforms;
  if (uniforms) {
    for (const u of Object.values(uniforms)) {
      const v = u?.value;
      if (v && typeof v === 'object' && (v as Texture).isTexture) out.add(v as Texture);
    }
  }
}

/** Walks the scene and estimates what its meshes, textures and shadow maps hold on the GPU. */
export function estimateGpuMemory(scene: Object3D): GpuMemoryEstimate {
  const geometries = new Set<BufferGeometry>();
  const textures = new Set<Texture>();
  let shadowBytes = 0;
  scene.traverse((object) => {
    if (object instanceof Mesh || (object as Mesh).isMesh || (object as { isPoints?: boolean }).isPoints) {
      const mesh = object as Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of materials) if (m) materialTextures(m, textures);
    }
    const light = object as Object3D & { isLight?: boolean; isPointLight?: boolean; shadow?: { mapSize: { x: number; y: number } } };
    if (light.isLight && light.castShadow && light.shadow) {
      const size = light.shadow.mapSize;
      shadowBytes += size.x * size.y * 4 * (light.isPointLight ? 6 : 1);
    }
  });
  const background = (scene as Object3D & { background?: unknown; environment?: unknown });
  for (const t of [background.background, background.environment]) {
    if (t && typeof t === 'object' && (t as Texture).isTexture) textures.add(t as Texture);
  }
  let geometryTotal = 0;
  for (const g of geometries) geometryTotal += geometryBytes(g);
  let textureTotal = 0;
  // Clones share their source (one upload): count each source once.
  const sources = new Set<unknown>();
  for (const t of textures) {
    if (sources.has(t.source)) continue;
    sources.add(t.source);
    textureTotal += textureBytes(t);
  }
  return { geometryBytes: geometryTotal, textureBytes: textureTotal, shadowBytes, geometries: geometries.size, textures: textures.size };
}

/** Drawing buffer plus a typical post stack (scene, depth, AO, bloom chain, SMAA): about 6 full-size RGBA targets. */
export function framebufferBytes(width: number, height: number): number {
  return Math.round(width * height * 4 * 6);
}
