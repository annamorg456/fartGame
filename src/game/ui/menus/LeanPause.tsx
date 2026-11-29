// The Esc menu on the lean runtime (the studio runtime has its own, ui/menus/PauseMenu.tsx, which needs the studio's
// playback): Resume, the chapter's goals (the story only), the keys, the settings, and Save and quit in free roam (free play: back to the title; the tutorial:
// Skip the tutorial). Esc opens and closes it; losing the mouse lock in free roam or a session (Esc while the view has
// the mouse, or another window) opens it too. The world holds while it is up.
import '../logic.css';
import { useEffect } from 'react';
import { canPause, closePause, openPause, usePauseUi } from '../../world/pauseUi.ts';
import { useGame } from '../../world/store.ts';
import { Goals } from './Goals.tsx';
import { KeyList } from './KeyList.tsx';
import { SettingsPanel } from './SettingsPanel.tsx';

export function LeanPause({ onQuit }: { onQuit: () => void }) {
  const open = usePauseUi((s) => s.open);
  const tab = usePauseUi((s) => s.tab);
  const phase = useGame((s) => s.phase);
  const tutorial = useGame((s) => s.tutorial);
  const freePlay = useGame((s) => s.freePlay);
  useEffect(() => {
    // The Esc that releases the mouse lock opens the menu through the lock change; a browser that also delivers that Esc
    // as a key must not close it again at once.
    let lockOpenedAt = -1e9;
    // Capture: before the fridge's own Esc (which closes it), so an Esc that closes the fridge never opens the menu too.
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'Escape' || e.repeat) return;
      if (!usePauseUi.getState().open) openPause();
      else if (performance.now() - lockOpenedAt > 400) closePause();
    };
    let locked = false;
    const onLock = (): void => {
      const now = !!document.pointerLockElement;
      if (locked && !now && canPause() && openPause()) lockOpenedAt = performance.now();
      locked = now;
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerlockchange', onLock);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerlockchange', onLock);
    };
  }, []);
  if (!open) return null;
  const quitLabel = tutorial ? 'Skip the tutorial' : freePlay ? 'Back to the title' : 'Save and quit';
  const on = (t: string): string => `game-button la-tab${tab === t ? ' is-on' : ''}`;
  return (
    <div className="la-screen" data-testid="pause">
      <div className="la-card la-pause">
        <div className="la-pause-side">
          <div className="la-title">Paused</div>
          <button type="button" className="game-button game-button--primary" data-testid="resume" onClick={closePause}>Resume</button>
          {!freePlay && !tutorial && <button type="button" className={on('goals')} data-testid="tab-goals" onClick={() => usePauseUi.setState({ tab: 'goals' })}>Goals</button>}
          <button type="button" className={on('keys')} data-testid="tab-keys" onClick={() => usePauseUi.setState({ tab: 'keys' })}>Keys</button>
          <button type="button" className={on('settings')} data-testid="tab-settings" onClick={() => usePauseUi.setState({ tab: 'settings' })}>Settings</button>
          {phase === 'roam' && (
            <button type="button" className="game-button la-tab" data-testid="quit" onClick={() => {
              closePause();
              onQuit();
            }}>{quitLabel}</button>
          )}
        </div>
        <div className="la-pause-main">{tab === 'goals' ? <Goals /> : tab === 'settings' ? <SettingsPanel /> : <KeyList />}</div>
      </div>
    </div>
  );
}
