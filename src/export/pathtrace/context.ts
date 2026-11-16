// What the path tracer needs from the live viewport (SPEC §34.6, LGT3), provided by the render host after the scene
// is posed at the sample: the renderer, scene and camera, and the frame's look (tone mapping, exposure, white balance)
// so the path traced still matches the raster render's exposure and color.
import type { Camera, Scene, Texture, ToneMapping, WebGLRenderer } from 'three';

export interface PathTraceContext {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: Camera;
  /** The preset's tone mapping operator (applied once, in the final blit). */
  toneMapping: ToneMapping;
  /** Linear exposure (2^EV of the preset and the driving camera). */
  exposure: number;
  /** Linear per-channel white balance gains of the driving camera ([1, 1, 1] = neutral). */
  whiteBalance: readonly [number, number, number];
  /**
   * Equirect environment the path tracer can sample (the scene's own environment is prefiltered); null = a neutral
   * gradient sky stands in (the studio's procedural room environment).
   */
  environment: Texture | null;
}
