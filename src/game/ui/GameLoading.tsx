// The game's loading screen (docs/GAME_PLAN.md §12.4): the studio's scene loading state (src/viewport/loading:
// models, materials, textures, first frames) shown the game's way. Not over the title or the creator.
import { useEffect, useState } from 'react';
import { useSceneLoading } from '../../viewport/loading/sceneLoading.ts';
import { useGame } from '../world/store.ts';
import { useLogic } from './logic/store.ts';

const LINES = [
  'Warming up the beans…',
  'Fluffing the couch cushions…',
  'Opening a window (just in case)…',
  'Sophie is getting ready…',
];

export function GameLoading() {
  const visible = useSceneLoading((s) => s.visible);
  const fading = useSceneLoading((s) => s.fading);
  const progress = useSceneLoading((s) => s.progress);
  const phase = useGame((s) => s.phase);
  const [line, setLine] = useState(0);
  // The pause menu parks the phase on 'loading' (it stops the world's frame logic): no loading screen for it.
  const paused = useLogic((s) => s.paused !== null);
  const busy = phase === 'loading' && !paused;
  const shown = (visible || busy) && phase !== 'title' && phase !== 'creator' && phase !== 'boot';
  useEffect(() => {
    if (!shown) return;
    const id = window.setInterval(() => setLine((n) => (n + 1) % LINES.length), 4000);
    return () => window.clearInterval(id);
  }, [shown]);
  if (!shown) return null;
  return (
    <div className={`game-loading${fading && !busy ? ' game-loading--fading' : ''}`} data-testid="game-loading">
      <div className="game-loading-title">PASS OUT</div>
      <div className="game-loading-bar"><div style={{ width: `${Math.round(Math.min(1, Math.max(0.04, progress)) * 100)}%` }} /></div>
      <div className="game-loading-line">{LINES[line]}</div>
    </div>
  );
}
