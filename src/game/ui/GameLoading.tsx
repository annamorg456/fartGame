// The game's loading screen (docs/GAME_PLAN.md §12.4): the studio's scene loading state (src/viewport/loading:
// models, materials, textures, first frames) shown the game's way. Not over the title or the creator.
import { useSceneLoading } from '../../viewport/loading/sceneLoading.ts';
import { useGame } from '../world/store.ts';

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
  const busy = phase === 'loading';
  if ((!visible && !busy) || phase === 'title' || phase === 'creator' || phase === 'boot') return null;
  const line = LINES[Math.floor(Date.now() / 4000) % LINES.length];
  return (
    <div className={`game-loading${fading && !busy ? ' game-loading--fading' : ''}`} data-testid="game-loading">
      <div className="game-loading-title">PASS OUT</div>
      <div className="game-loading-bar"><div style={{ width: `${Math.round(Math.min(1, Math.max(0.04, progress)) * 100)}%` }} /></div>
      <div className="game-loading-line">{line}</div>
    </div>
  );
}
