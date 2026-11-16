// Environment maps (SPEC §9.4): Poly Haven .hdr files, loaded once per URL and prefiltered (PMREM) once per
// renderer. Callers never dispose the result; the cache owns it. LGT3: `equirectOf` gives back the source equirect.
import { type DataTexture, EquirectangularReflectionMapping, PMREMGenerator, type Texture, type WebGLRenderer } from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { trackLoad } from './loadTracker.ts';

const loader = new HDRLoader();
const raw = new Map<string, Promise<DataTexture>>();
const prefiltered = new WeakMap<WebGLRenderer, Map<string, Promise<Texture>>>();
/** LGT3: the equirect .hdr behind each prefiltered environment (the path tracer samples the equirect). */
const sources = new WeakMap<Texture, DataTexture>();

/** The equirect texture a `loadEnvironment` result was made from (null for other environments). */
export const equirectOf = (environment: Texture | null): DataTexture | null => (environment ? sources.get(environment) ?? null : null);

function loadHdr(url: string): Promise<DataTexture> {
  let entry = raw.get(url);
  if (!entry) {
    entry = trackLoad(loader.loadAsync(url)).then((texture) => {
      texture.mapping = EquirectangularReflectionMapping;
      return texture;
    });
    entry.catch(() => raw.delete(url));
    raw.set(url, entry);
  }
  return entry;
}

/** The PMREM environment of an .hdr file for `renderer`. */
export function loadEnvironment(renderer: WebGLRenderer, url: string): Promise<Texture> {
  let perRenderer = prefiltered.get(renderer);
  if (!perRenderer) {
    perRenderer = new Map();
    prefiltered.set(renderer, perRenderer);
  }
  let entry = perRenderer.get(url);
  if (!entry) {
    const map = perRenderer;
    entry = loadHdr(url).then((texture) => {
      const pmrem = new PMREMGenerator(renderer);
      const target = pmrem.fromEquirectangular(texture);
      pmrem.dispose();
      sources.set(target.texture, texture);
      return target.texture;
    });
    entry.catch(() => map.delete(url));
    perRenderer.set(url, entry);
  }
  return entry;
}
