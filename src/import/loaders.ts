// Format loaders for imported models (SPEC §12, B16): GLB/glTF (GLTFLoader with meshopt, Draco and KTX2), FBX
// (FBXLoader), OBJ + MTL (OBJLoader + MTLLoader). Models reference other files by name (a glTF's .bin and textures,
// an OBJ's MTL and maps, an FBX's external textures): a LoadingManager URL modifier maps every reference to one of the
// files imported with the model (by relative path, else by file name, case-insensitive), records which ones were used,
// and turns references to files that were not imported into a plain grey texture (listed as missing). The parse
// resolves only when every texture it started has finished loading. Browser only.
import { LoadingManager, type Object3D } from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import dracoWasmUrl from 'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url';
import dracoWrapperUrl from 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url';
import basisWasmUrl from 'three/examples/jsm/libs/basis/basis_transcoder.wasm?url';
import basisJsUrl from 'three/examples/jsm/libs/basis/basis_transcoder.js?url';
import type { ImportedModelFormat } from '../document/types.ts';
import { ImportError } from './errors.ts';
import { importRenderer } from './renderer.ts';
import { gltfBufferUris, NameIndex, objMaterialLibraries, pickMaterialLibrary, referenceKey } from './resolve.ts';

/** A model and the files that came with it (bytes or blobs). */
export interface ModelSource {
  name: string;
  format: ImportedModelFormat;
  data: Blob;
  parts: ReadonlyArray<{ name: string; path?: string; data: Blob }>;
}

export interface ParsedModel {
  object: Object3D;
  /** Names of the parts the model referenced (they are stored with it). */
  used: string[];
  /** References that matched no imported file. */
  missing: string[];
}

export { ImportError };

/** A manager whose loads of `name` go to `url` (decoder files bundled by Vite under hashed names). */
function decoderManager(files: Readonly<Record<string, string>>): LoadingManager {
  const manager = new LoadingManager();
  manager.setURLModifier((url) => files[url.split('/').pop() ?? url] ?? url);
  return manager;
}

let draco: DRACOLoader | null = null;
let ktx2: KTX2Loader | null = null;

function dracoLoader(): DRACOLoader {
  draco ??= new DRACOLoader(decoderManager({ 'draco_wasm_wrapper.js': dracoWrapperUrl, 'draco_decoder.wasm': dracoWasmUrl }))
    .setDecoderPath('').setDecoderConfig({ type: 'wasm' });
  return draco;
}

function ktx2Loader(): KTX2Loader | null {
  const renderer = importRenderer();
  if (!renderer) return null;
  if (!ktx2) {
    ktx2 = new KTX2Loader(decoderManager({ 'basis_transcoder.js': basisJsUrl, 'basis_transcoder.wasm': basisWasmUrl })).setTranscoderPath('');
    ktx2.detectSupport(renderer);
  }
  return ktx2;
}

let greyUrl: string | null = null;

/** A 4×4 light grey PNG: what references to missing textures load instead. */
function greyTexture(): string {
  if (!greyUrl) {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 4;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#bdbdbd';
      ctx.fillRect(0, 0, 4, 4);
    }
    greyUrl = canvas.toDataURL('image/png');
  }
  return greyUrl;
}

/** Maps references to object URLs of the parts; tracks pending loads so the parse can wait for its textures. */
class Resolver {
  readonly manager = new LoadingManager();
  readonly used = new Set<string>();
  readonly missing = new Set<string>();
  private readonly index: NameIndex<{ name: string; path?: string; data: Blob }>;
  private readonly urls = new Map<string, string>();
  private pending = 0;
  private idle: Array<() => void> = [];

  constructor(parts: ModelSource['parts']) {
    this.index = new NameIndex(parts);
    this.manager.setURLModifier((url) => this.resolve(url));
    this.manager.addHandler(/\.tga$/i, new TGALoader(this.manager));
    const start = this.manager.itemStart.bind(this.manager);
    const end = this.manager.itemEnd.bind(this.manager);
    this.manager.itemStart = (url) => {
      this.pending++;
      start(url);
    };
    this.manager.itemEnd = (url) => {
      end(url);
      this.pending = Math.max(0, this.pending - 1);
      if (this.pending === 0) for (const done of this.idle.splice(0)) done();
    };
  }

  /** The object URL of a part ('' for none). Marks it used. */
  urlOf(part: { name: string; data: Blob }): string {
    this.used.add(part.name);
    let url = this.urls.get(part.name);
    if (!url) {
      url = URL.createObjectURL(part.data);
      this.urls.set(part.name, url);
    }
    return url;
  }

  find(ref: string): { name: string; path?: string; data: Blob } | undefined {
    return this.index.find(ref);
  }

  private resolve(url: string): string {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    const part = this.index.find(url);
    if (part) return this.urlOf(part);
    const key = referenceKey(url);
    if (key) this.missing.add(url.split(/[\\/]/).pop() ?? url);
    return greyTexture();
  }

  /** Resolves when no load started through the manager is still running (bounded). */
  settle(timeoutMs = 30_000): Promise<void> {
    if (this.pending === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.idle.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  dispose(): void {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}

/** Parses a model with its parts. Throws an ImportError with a readable message for broken or unsupported files. */
export async function parseModel(source: ModelSource): Promise<ParsedModel> {
  const resolver = new Resolver(source.parts);
  try {
    const object = await parseFormat(source, resolver);
    await resolver.settle();
    // The microtask after the last load lets loaders assign the textures.
    await Promise.resolve();
    return { object, used: [...resolver.used], missing: [...resolver.missing].sort((a, b) => a.localeCompare(b)) };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new ImportError(`"${source.name}" could not be read. The file may be broken or use an unsupported version.`, [reason]);
  } finally {
    // Images have decoded by now; the URLs are no longer needed.
    resolver.dispose();
  }
}

async function parseFormat(source: ModelSource, resolver: Resolver): Promise<Object3D> {
  switch (source.format) {
    case 'glb':
    case 'gltf': {
      const buffer = await source.data.arrayBuffer();
      if (source.format === 'gltf') {
        const missing = gltfBufferUris(new TextDecoder().decode(buffer)).filter((uri) => !resolver.find(uri));
        if (missing.length) throw new ImportError(`"${source.name}" needs ${missing.length === 1 ? 'a file' : 'files'} that were not imported with it. Drop the whole folder.`, missing);
      }
      const loader = new GLTFLoader(resolver.manager).setMeshoptDecoder(MeshoptDecoder).setDRACOLoader(dracoLoader());
      const ktx = ktx2Loader();
      if (ktx) loader.setKTX2Loader(ktx);
      const gltf = await loader.parseAsync(buffer, '');
      // B17: the model's own animations travel with the scene (FBX objects carry theirs already).
      gltf.scene.animations = gltf.animations;
      return gltf.scene;
    }
    case 'fbx': {
      const buffer = await source.data.arrayBuffer();
      return new FBXLoader(resolver.manager).parse(buffer, '');
    }
    case 'obj': {
      const text = await source.data.text();
      if (!/^\s*(v|f)\s/m.test(text)) throw new ImportError(`"${source.name}" is not a readable OBJ file (no vertices or faces).`);
      const loader = new OBJLoader(resolver.manager);
      const libs = objMaterialLibraries(text);
      const mtl = pickMaterialLibrary(source.name, libs, source.parts);
      if (mtl) {
        resolver.urlOf(mtl);
        const creator = new MTLLoader(resolver.manager).parse(await mtl.data.text(), '');
        creator.preload();
        loader.setMaterials(creator);
      } else {
        for (const lib of libs) resolver.missing.add(lib);
      }
      return loader.parse(text);
    }
  }
}
