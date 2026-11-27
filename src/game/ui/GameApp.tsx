// The game's screen: the 3D view (mounted once the asset list is in, and kept for the whole game) with the screens of
// the current phase on top (title, creator, the HUD in free roam, the session's bar, the result card).
import { useEffect } from 'react';
import { useAssets } from '../../app/assets.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import { enterRoam } from '../world/flow.ts';
import { useGame } from '../world/store.ts';
import { WorldDriver } from '../world/WorldDriver.tsx';
import { GameLoading } from './GameLoading.tsx';
import { GameViewport } from './GameViewport.tsx';

export function GameApp() {
  const registry = useAssets((s) => s.registry);
  const assetError = useAssets((s) => s.error);
  const phase = useGame((s) => s.phase);
  const error = useGame((s) => s.error);

  useEffect(() => {
    if (registry && phase === 'boot') useGame.setState({ phase: 'title' });
  }, [registry, phase]);

  return (
    <div className="game">
      {registry && <GameViewport><WorldDriver /></GameViewport>}
      <GameLoading />
      {phase === 'boot' && <div className="game-screen game-boot">Loading…</div>}
      {phase === 'title' && <Title />}
      {(error ?? assetError) && <div className="game-error" role="alert">{error ?? assetError}</div>}
    </div>
  );
}

function Title() {
  const start = (): void => {
    void enterRoam(newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: Date.now() }));
  };
  return (
    <div className="game-screen game-title">
      <h1 className="game-logo">PASS OUT</h1>
      <p className="game-tagline">She wants to. Make it bigger.</p>
      <div className="game-menu">
        <button type="button" className="game-button game-button--primary" onClick={start}>New game</button>
      </div>
    </div>
  );
}
