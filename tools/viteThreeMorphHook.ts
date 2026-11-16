// PERF11 (SPEC §45.11): a small patch of three.js's WebGLMorphtargets so the app can supply packed morph textures
// (src/character/morphs/morphTextures.ts). Applied to `three/build/three.module.js` in builds and in the dev server's
// dependency pre-bundling. It only adds a call to `globalThis.__ssMorphTextures` when that hook is registered, plus a
// flag that tells the app the patch is present; without the hook three behaves exactly as before. If three's code
// changes shape the patch is skipped with a warning and the app keeps three's dense layout.

const MARKER = 'function WebGLMorphtargets( gl, capabilities, textures ) {';
const ANCHOR = '\t\tlet entry = morphTextures.get( geometry );\n';

const HOOK = `\t\tconst ssHook = globalThis.__ssMorphTextures;
\t\tif ( ssHook !== undefined ) {
\t\t\tconst ssPrevious = morphTextures.get( geometry );
\t\t\tif ( ssPrevious === undefined || ssPrevious.count !== morphTargetsCount ) {
\t\t\t\tif ( ssPrevious !== undefined ) ssPrevious.texture.dispose();
\t\t\t\tconst ssBuilt = ssHook.build( geometry, morphTargetsCount, capabilities.maxTextureSize );
\t\t\t\tconst ssDispose = function () {
\t\t\t\t\tssBuilt.texture.dispose();
\t\t\t\t\tif ( morphTextures.get( geometry )?.texture === ssBuilt.texture ) morphTextures.delete( geometry );
\t\t\t\t\tgeometry.removeEventListener( 'dispose', ssDispose );
\t\t\t\t};
\t\t\t\tgeometry.addEventListener( 'dispose', ssDispose );
\t\t\t\tmorphTextures.set( geometry, { count: morphTargetsCount, texture: ssBuilt.texture, size: new Vector2( ssBuilt.width, ssBuilt.height ) } );
\t\t\t}
\t\t}
`;

/** Patches three.module.js source, or returns null when the expected code is not found exactly once. */
export function patchThreeMorphs(code: string): string | null {
  if (code.split(MARKER).length !== 2 || code.split(ANCHOR).length !== 2) return null;
  return code
    .replace(MARKER, `globalThis.__ssMorphHookPatched = true;\n${MARKER}`)
    .replace(ANCHOR, `${HOOK}${ANCHOR}`);
}

const isThreeModule = (id: string): boolean => id.replace(/\\/g, '/').split('?')[0]!.endsWith('/three/build/three.module.js');

interface TransformPlugin {
  name: string;
  transform(code: string, id: string): string | null;
}

/** The same transform for Vite's build and for the dependency optimizer (Rolldown). */
export function threeMorphHook(): TransformPlugin {
  let warned = false;
  return {
    name: 'ss-three-morph-hook',
    transform(code, id) {
      if (!isThreeModule(id)) return null;
      const patched = patchThreeMorphs(code);
      if (patched === null && !warned) {
        warned = true;
        console.warn('[ss-three-morph-hook] three.js WebGLMorphtargets changed; packed morph targets stay off (PERF11)');
      }
      return patched;
    },
  };
}
