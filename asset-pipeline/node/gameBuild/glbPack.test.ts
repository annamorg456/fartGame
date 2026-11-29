// The release's GLB packing: the same geometry within its grid, clips and indices untouched, shared images by name.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { beforeAll, describe, expect, it } from 'vitest';
import { filesOfPack } from './gameAssets.ts';
import { imagesOf, packGlb, readGlb, toGrid } from './glbPack.ts';

const COUNT = 300;
/** A GLB as the pipeline writes them: meshopt, float morphs, one clip, an embedded image. */
async function sample(): Promise<Uint8Array> {
  const d = new Document();
  const buffer = d.createBuffer();
  const floats = (n: number, f: (i: number) => number): Float32Array<ArrayBuffer> => Float32Array.from({ length: n }, (_, i) => f(i));
  const position = d.createAccessor().setType('VEC3').setArray(floats(COUNT * 3, (i) => Math.sin(i * 0.37) * 1.7)).setBuffer(buffer);
  const uv = d.createAccessor().setType('VEC2').setArray(floats(COUNT * 2, (i) => (i * 0.137) % 1)).setBuffer(buffer);
  const morph = d.createAccessor().setType('VEC3').setArray(floats(COUNT * 3, (i) => (i % 7 ? Math.sin(i) * 1e-7 : 0.004 * Math.cos(i)))).setBuffer(buffer);
  const index = d.createAccessor().setType('SCALAR').setArray(Uint16Array.from({ length: COUNT }, (_, i) => i)).setBuffer(buffer);
  const image = d.createTexture('skin').setMimeType('image/png').setImage(Uint8Array.from({ length: 64 }, (_, i) => i));
  const material = d.createMaterial('skin').setBaseColorTexture(image);
  const prim = d.createPrimitive().setAttribute('POSITION', position).setAttribute('TEXCOORD_0', uv).setIndices(index).setMaterial(material)
    .addTarget(d.createPrimitiveTarget().setAttribute('POSITION', morph));
  const node = d.createNode('body').setMesh(d.createMesh().addPrimitive(prim).setExtras({ targetNames: ['smirk'] }));
  d.createScene().addChild(node);
  const times = d.createAccessor().setType('SCALAR').setArray(floats(9, (i) => i / 30)).setBuffer(buffer);
  const moves = d.createAccessor().setType('VEC3').setArray(floats(27, (i) => i * 0.0123)).setBuffer(buffer);
  const sampler = d.createAnimationSampler().setInput(times).setOutput(moves);
  d.createAnimation('walk').addSampler(sampler).addChannel(d.createAnimationChannel().setTargetNode(node).setTargetPath('translation').setSampler(sampler));
  d.createExtension(EXTMeshoptCompression).setRequired(true);
  return io().writeBinary(d);
}
const io = (): NodeIO => new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const worst = (a: ArrayLike<number>, b: ArrayLike<number>): number => Math.max(...Array.from(a, (v, i) => Math.abs(v - b[i]!)));

describe('packGlb', () => {
  beforeAll(async () => {
    await MeshoptEncoder.ready;
    await MeshoptDecoder.ready;
  });

  it('keeps the geometry within its grid and the clips exactly', async () => {
    const raw = await sample();
    const packed = await packGlb(raw);
    const [a, b] = [await io().readBinary(raw), await io().readBinary(packed)];
    const prims = [a, b].map((d) => d.getRoot().listMeshes()[0]!.listPrimitives()[0]!);
    for (const name of ['POSITION', 'TEXCOORD_0']) {
      const arrays = prims.map((p) => p.getAttribute(name)!.getArray()!);
      expect(arrays[1]).toBeInstanceOf(Float32Array);
      expect(worst(arrays[0]!, arrays[1]!)).toBeLessThanOrEqual(2 ** -17 + 1e-7);
    }
    const morphs = prims.map((p) => p.listTargets()[0]!.getAttribute('POSITION')!.getArray()!);
    expect(worst(morphs[0]!, morphs[1]!)).toBeLessThanOrEqual(2 ** -17 + 1e-7);
    expect(prims[1]!.getIndices()!.getArray()).toEqual(prims[0]!.getIndices()!.getArray());
    const clips = [a, b].map((d) => d.getRoot().listAnimations()[0]!.listSamplers()[0]!);
    expect(clips[1]!.getInput()!.getArray()).toEqual(clips[0]!.getInput()!.getArray());
    expect(clips[1]!.getOutput()!.getArray()).toEqual(clips[0]!.getOutput()!.getArray());
    expect(b.getRoot().listTextures()[0]!.getImage()).toEqual(a.getRoot().listTextures()[0]!.getImage());
    expect(packed.length).toBeLessThan(raw.length);
  });

  it('names a shared image instead of holding it', async () => {
    const raw = await sample();
    const [image] = imagesOf(raw);
    expect(image!.file).toMatch(/^[0-9a-f]{16}\.png$/);
    const packed = await packGlb(raw, new Set([image!.file]), (f) => `../../tex/${f}`);
    const { json } = readGlb(packed);
    expect(json.images).toEqual([expect.objectContaining({ uri: `../../tex/${image!.file}` })]);
    expect(json.images![0]!.bufferView).toBeUndefined();
    expect(imagesOf(packed)).toEqual([]);
    const { json: before } = readGlb(raw);
    expect(json.bufferViews!.length).toBe(before.bufferViews!.length - 1);
  });

  it('leaves what does not fit the grid alone', () => {
    expect(toGrid(Float32Array.of(1, 200), -16)).toBeNull();
    expect(toGrid(Float32Array.of(Number.NaN), -16)).toBeNull();
    expect(toGrid(Float32Array.of(-0.5), -16)![0]).toBe((-16 << 24) | (-32768 & 0xffffff));
  });

  it('finds every file a pack names', () => {
    expect(filesOfPack({ a: { glb: 'chars/him/skin.glb', n: 'not a file', u: ['sounds/fart_long/x-1.ogg'] }, b: 'house/day/lm_living.ktx2' })).toEqual([
      'chars/him/skin.glb', 'house/day/lm_living.ktx2', 'sounds/fart_long/x-1.ogg',
    ]);
  });
});
