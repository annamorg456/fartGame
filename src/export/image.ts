// Image export (SPEC §13.1, B15): output sizes (viewport, 1080p, 4K, custom up to the GPU's limit) in the frame of the
// rendering camera, the supersampling factor within GPU and memory limits, the file name, and saving through the File
// System Access API or a download. The render itself is offlineRenderer.ts. Size math is pure and unit-tested.
import { fileSafeName } from '../persistence/projectFiles.ts';

export type ImageSizePreset = 'viewport' | '1080p' | '4k' | 'custom';

export const IMAGE_SIZE_PRESETS: ReadonlyArray<{ id: ImageSizePreset; label: string }> = [
  { id: 'viewport', label: 'Viewport size' },
  { id: '1080p', label: '1080p' },
  { id: '4k', label: '4K' },
  { id: 'custom', label: 'Custom' },
];

/** Short side of the fixed presets (the long side follows the camera's aspect: 16:9 → 1920×1080, 9:16 → 1080×1920). */
const SHORT_SIDE: Readonly<Record<'1080p' | '4k', number>> = { '1080p': 1080, '4k': 2160 };
export const MIN_IMAGE_SIDE = 16;
/** Render pixels allowed per render (drawing buffer plus the post stack's buffers): 4096² ≈ 16.8 MP. */
export const RENDER_PIXEL_BUDGET = 4096 * 4096;

export interface Size {
  width: number;
  height: number;
}

const clampSide = (v: number, max: number): number => Math.max(MIN_IMAGE_SIDE, Math.min(Math.round(v), Math.max(MIN_IMAGE_SIDE, max)));

/** Fits a size inside `maxSide` on both axes, keeping its aspect. */
export function fitSize(size: Size, maxSide: number): Size {
  const scale = Math.min(1, maxSide / Math.max(size.width, size.height, 1));
  return { width: clampSide(size.width * scale, maxSide), height: clampSide(size.height * scale, maxSide) };
}

/**
 * The output size of a preset for a camera frame of aspect `ratio` (width / height). `viewport` is the camera frame
 * inside the viewport's pixel size (as framed on screen), `custom` is taken as given; everything stays within `maxSide`.
 */
export function imageSize(preset: ImageSizePreset, ratio: number, viewport: Size, custom: Size, maxSide: number): Size {
  const r = ratio > 0 && Number.isFinite(ratio) ? ratio : 16 / 9;
  if (preset === 'custom') return fitSize(custom, maxSide);
  if (preset === 'viewport') {
    const width = Math.min(viewport.width, viewport.height * r);
    return fitSize({ width, height: width / r }, maxSide);
  }
  const short = SHORT_SIDE[preset];
  return fitSize(r >= 1 ? { width: short * r, height: short } : { width: short, height: short / r }, maxSide);
}

/**
 * Supersampling factor for an output size: the quality's target, reduced so the render stays within the GPU's
 * largest render size and the pixel budget (SPEC §9.5: "reduced automatically if the target size exceeds GPU limits").
 * Quarter steps, never below 1.
 */
export function supersampleFor(size: Size, target: number, maxSide: number, budget = RENDER_PIXEL_BUDGET): number {
  const bySide = maxSide / Math.max(size.width, size.height, 1);
  const byBudget = Math.sqrt(budget / Math.max(1, size.width * size.height));
  const s = Math.min(target, bySide, byBudget);
  return Math.max(1, Math.floor(s * 4) / 4);
}

/** Render (drawing buffer) size for an output size and supersampling factor. */
export function renderSize(size: Size, supersample: number): Size {
  return { width: Math.max(1, Math.round(size.width * supersample)), height: Math.max(1, Math.round(size.height * supersample)) };
}

/** `<project> <τ>s <w>x<h>.png`, file-system safe. */
export function imageFileName(projectName: string, outTime: number, size: Size): string {
  const time = (Math.round(outTime * 100) / 100).toFixed(2);
  return `${fileSafeName(projectName)} ${time}s ${size.width}x${size.height}.png`;
}

// The save picker is not in TypeScript's DOM lib yet.
interface SaveFilePickerOptions {
  suggestedName?: string;
  id?: string;
  startIn?: 'pictures' | 'downloads' | 'documents';
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}
type SaveFilePicker = (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;

/**
 * Saves an image: the File System Access save picker when the browser has one, else a download. Resolves false when
 * the user cancels the picker.
 */
export async function saveImage(blob: Blob, fileName: string): Promise<boolean> {
  const picker = (globalThis as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: fileName, id: 'scene-studio-render', startIn: 'pictures',
        types: [{ description: 'PNG image', accept: { 'image/png': ['.png'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') return false;
      console.warn('Save picker failed, downloading instead', error);
    }
  }
  downloadBlob(blob, fileName);
  return true;
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
