// Steps the live scene through time for the contact scan (SPEC §41, CLIP1), like the offline renderer's host
// (viewportHost.ts): begin pauses playback and the editor loop (frameloop 'never'); each step puts the playhead at a
// scene time and runs every frame callback with R3F `advance` while `gl.render` is stubbed out, so the scene is posed,
// placed and adapted exactly as for playback and rendering, but nothing is drawn; end restores the playhead and loop.
// B18: the R3F host class lives in viewportScanHost.ts (viewport chunk); this registry stays light for the app shell.

export interface ScanHost {
  begin(): void;
  /** Poses the scene at scene time t (`dt` seconds after the previous step). */
  step(t: number, dt: number): void;
  end(): void;
}

let host: ScanHost | null = null;

export function registerScanHost(next: ScanHost | null): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

export const scanHost = (): ScanHost | null => host;

