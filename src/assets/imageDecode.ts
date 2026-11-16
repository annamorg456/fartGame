// Off-thread image decode (PERF11, SPEC §45.11). three's TextureLoader hands an <img> to WebGL, which decodes it on
// the main thread during the first upload (20–60 ms for a 2048² map, inside a frame). Here the file is fetched and
// decoded with createImageBitmap (off the main thread) with the unpack settings three uses for <img> textures in this
// app: the vertical flip done at decode time (WebGL ignores UNPACK_FLIP_Y for bitmaps), no premultiplied alpha and no
// colour-space conversion (three passes NONE for linear and sRGB textures alike, sRGB primaries being the working
// primaries). The texture's flipY is then false. Falls back to TextureLoader without createImageBitmap or with
// `?mainDecode` (a check that the pixels match). No React.
import { Texture, TextureLoader } from 'three';

const bitmaps = typeof createImageBitmap === 'function' && typeof fetch === 'function'
  && !(typeof location !== 'undefined' && new URLSearchParams(location.search).has('mainDecode'));
let fallback: TextureLoader | null = null;

/**
 * A texture of the image at `url`. `flipY` is the layout the caller wants (TextureLoader's default true; false for
 * maps laid out like glTF textures). The caller sets the colour space and sampling as before.
 */
export async function loadImageTexture(url: string, flipY: boolean): Promise<Texture> {
  if (!bitmaps) {
    const texture = await (fallback ??= new TextureLoader()).loadAsync(url);
    texture.flipY = flipY;
    return texture;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status})`);
  const bitmap = await createImageBitmap(await response.blob(), {
    imageOrientation: flipY ? 'flipY' : 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
  });
  const texture = new Texture(bitmap);
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}
