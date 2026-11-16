// Registers the viewport for scene loading (SPEC §20.2) and starts it: at startup (until the asset registry and the
// first scene are ready) and on every heavy document change, including undo and redo (heavyChange.ts). Mounted
// inside the Canvas; the screen itself is LoadingOverlay.
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { useAssets } from '../../app/assets.ts';
import { docs } from '../../document/store.ts';
import { heavyChange } from './heavyChange.ts';
import { registerImportRenderer } from '../../import/renderer.ts';
import { registerLoadingHost, sceneLoading } from './sceneLoading.ts';

/** Resolves once the asset registry has loaded (or failed). */
function registryReady(): Promise<void> {
  const ready = (): boolean => {
    const { registry, error } = useAssets.getState();
    return registry != null || error != null;
  };
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = useAssets.subscribe(() => {
      if (!ready()) return;
      unsubscribe();
      resolve();
    });
  });
}

export function LoadingHost() {
  const get = useThree((s) => s.get);

  useEffect(() => {
    const unregister = registerLoadingHost(get);
    // B16: KTX2 textures in imported glTFs need the renderer to pick a GPU format.
    registerImportRenderer(get().gl);
    void sceneLoading.begin('Loading Scene Studio', { waitFor: registryReady() });
    const unsubscribe = docs.store.subscribe((state, prev) => {
      const title = heavyChange(prev.doc, state.doc);
      if (title) void sceneLoading.begin(title, { auto: true });
    });
    return () => {
      unsubscribe();
      unregister();
      registerImportRenderer(null);
    };
  }, [get]);

  return null;
}
