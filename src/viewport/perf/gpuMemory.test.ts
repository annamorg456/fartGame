import { BoxGeometry, DataTexture, DirectionalLight, Group, Mesh, MeshStandardMaterial, PointLight } from 'three';
import { describe, expect, it } from 'vitest';
import { estimateGpuMemory, framebufferBytes, geometryBytes, textureBytes } from './gpuMemory.ts';

describe('GPU memory estimate (B18 perf HUD)', () => {
  it('counts shared geometries and textures once, plus shadow maps', () => {
    const geometry = new BoxGeometry();
    const map = new DataTexture(new Uint8Array(16 * 16 * 4), 16, 16);
    const material = new MeshStandardMaterial({ map });
    const scene = new Group();
    scene.add(new Mesh(geometry, material), new Mesh(geometry, material));
    const sun = new DirectionalLight();
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const lamp = new PointLight();
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(256, 256);
    scene.add(sun, lamp);
    const e = estimateGpuMemory(scene);
    expect(e.geometries).toBe(1);
    expect(e.textures).toBe(1);
    expect(e.geometryBytes).toBe(geometryBytes(geometry));
    expect(e.textureBytes).toBe(16 * 16 * 4);
    expect(e.shadowBytes).toBe(1024 * 1024 * 4 + 256 * 256 * 4 * 6);
  });

  it('adds a third for mipmaps of image textures', () => {
    const t = new DataTexture(null, 8, 8);
    t.image = { width: 64, height: 64 } as unknown as typeof t.image;
    t.generateMipmaps = true;
    expect(textureBytes(t)).toBe(Math.round(64 * 64 * 4 * 4 / 3));
    expect(framebufferBytes(100, 50)).toBe(100 * 50 * 24);
  });
});
