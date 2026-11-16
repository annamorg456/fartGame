// Viewport capture (B13): a still of what the viewport shows, for user template thumbnails ("Save as template") and
// the build-time template thumbnails (tools/templateThumbnails.ts). The ViewportCapture component registers itself
// here; the capture runs right after the post stack renders a frame, so the image matches the screen exactly.

export interface CaptureOptions {
  width: number;
  height: number;
  /** 'image/webp' (default) or 'image/png'. */
  type?: string;
  quality?: number;
}

export type Capturer = (options: CaptureOptions) => Promise<Blob | null>;

/** Library card size (16:9). */
export const TEMPLATE_THUMBNAIL_SIZE = { width: 384, height: 216 } as const;

let capturer: Capturer | null = null;

/** LGT1: captures waiting for the next frame; viewport helpers (light icons) hide while one is pending (renders). */
export const captureState = { pending: 0 };

/** Installs the live viewport's capturer; returns the uninstall function. */
export function registerCapturer(fn: Capturer): () => void {
  capturer = fn;
  return () => {
    if (capturer === fn) capturer = null;
  };
}

/** A still of the viewport, center-cropped to the requested aspect; null when no viewport is mounted. */
export function captureViewport(options: Partial<CaptureOptions> = {}): Promise<Blob | null> {
  if (!capturer) return Promise.resolve(null);
  return capturer({ ...TEMPLATE_THUMBNAIL_SIZE, ...options });
}

/** The centered source rectangle of aspect `ratio` that covers a `width` × `height` image. */
export function coverCrop(width: number, height: number, ratio: number): { x: number; y: number; width: number; height: number } {
  if (width <= 0 || height <= 0 || !(ratio > 0)) return { x: 0, y: 0, width: Math.max(0, width), height: Math.max(0, height) };
  if (width / height > ratio) {
    const w = height * ratio;
    return { x: (width - w) / 2, y: 0, width: w, height };
  }
  const h = width / ratio;
  return { x: 0, y: (height - h) / 2, width, height: h };
}
