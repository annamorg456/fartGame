// The WebGL renderer string (the perf HUD's fingerprint; PERF3: the GPU class behind the editor's DPR cap).

/** The unmasked renderer name when the browser exposes it, else the masked one. */
export function rendererName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}
