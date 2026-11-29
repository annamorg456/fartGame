// The title screen (docs/GAME_PLAN.md §3; GAME_LANES LA 8): New game, Continue (the save's name and day), Settings
// (with the key list). For adults; everyone in the game is 20 to 26.
import { useEffect, useState } from 'react';
import type { SaveState } from '../core/types.ts';
import { loadSlot } from '../world/saveSlot.ts';
import { KeyList } from './menus/KeyList.tsx';
import { SettingsPanel } from './menus/SettingsPanel.tsx';

export function Title({ onNew, onContinue, onFreePlay, onTutorial }: {
  onNew: () => void;
  onContinue: (s: SaveState) => void;
  onFreePlay?: () => void;
  /** The guided tutorial (the lean runtime), any time. */
  onTutorial?: () => void;
}) {
  const [saved, setSaved] = useState<SaveState | null>(null);
  const [panel, setPanel] = useState<null | 'settings' | 'keys'>(null);
  useEffect(() => {
    let alive = true;
    void loadSlot().then((s) => {
      if (alive) setSaved(s);
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="game-screen game-title" data-testid="title">
      <h1 className="game-logo">PASS OUT</h1>
      <p className="game-tagline">She wants to. You make it bigger.</p>
      <div className="game-menu">
        <button type="button" className="game-button game-button--primary" data-testid="new-game" onClick={onNew}>New game</button>
        <button type="button" className="game-button" data-testid="continue" disabled={!saved} onClick={() => saved && onContinue(saved)}>
          {saved ? `Continue · ${saved.him.name || 'You'}, day ${Math.floor(saved.time / 1440) + 1}` : 'Continue'}
        </button>
        {onTutorial && <button type="button" className="game-button" data-testid="tutorial" onClick={onTutorial}>Tutorial</button>}
        {onFreePlay && <button type="button" className="game-button" data-testid="free-play" onClick={onFreePlay}>Free play</button>}
        <button type="button" className="game-button" data-testid="title-settings" onClick={() => setPanel('settings')}>Settings</button>
      </div>
      {panel && (
        <div className="la-screen" data-testid="title-panel">
          <div className="la-card la-title-settings">
            <div className="la-row">
              <button type="button" className={`game-button la-tab${panel === 'settings' ? ' is-on' : ''}`} onClick={() => setPanel('settings')}>Settings</button>
              <button type="button" className={`game-button la-tab${panel === 'keys' ? ' is-on' : ''}`} data-testid="title-keys" onClick={() => setPanel('keys')}>Keys</button>
              <button type="button" className="game-button game-button--primary la-tab" data-testid="title-panel-close" onClick={() => setPanel(null)}>Back</button>
            </div>
            {panel === 'settings' ? <SettingsPanel /> : <KeyList />}
          </div>
        </div>
      )}
      <p className="game-small">For adults (18+). Everyone in the game is 20 to 26. Silly, never mean.{import.meta.env.PROD && <> <a href="credits.html" target="_blank" rel="noopener" className="game-credits-link">Credits</a></>}</p>
    </div>
  );
}
