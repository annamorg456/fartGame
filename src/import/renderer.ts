// The viewport's renderer for the import loaders (B16): KTX2 textures in imported glTFs need it to pick a GPU format.
// Kept apart from loaders.ts so the loaders stay in their own lazily loaded chunk (SPEC §15).
import type { WebGLRenderer } from 'three';

let renderer: WebGLRenderer | null = null;

export function registerImportRenderer(next: WebGLRenderer | null): void {
  renderer = next;
}

export function importRenderer(): WebGLRenderer | null {
  return renderer;
}
