// The pause menu (Esc; GAME_LANES LA 8): resume, the chapter's goals, settings, the keys, back to the title (the game
// is saved). The world holds while it is open.
import { writeSlot } from '../../world/saveSlot.ts';
import { bridge } from '../../world/bridge.ts';
import { game } from '../../world/store.ts';
import { setPaused } from '../logic/pause.ts';
import { logic, type Overlay, useLogic } from '../logic/store.ts';
import { Goals } from './Goals.tsx';
import { KeyList } from './KeyList.tsx';
import { SettingsPanel } from './SettingsPanel.tsx';

export function PauseMenu() {
  const overlay = useLogic((s) => s.overlay);
  const paused = useLogic((s) => s.paused);
  if (!paused?.menu || !overlay || overlay === 'phone') return null;
  const tab = (o: Overlay) => () => logic.set({ overlay: o });
  const quit = (): void => {
    const save = game.get().save;
    logic.set({ paused: null, overlay: null });
    if (save) void writeSlot(save);
    // A session left half way counts for nothing (the save is as it was before it).
    if (game.get().phase === 'session' || game.get().phase === 'result') bridge.get().dropSession();
    game.set({ phase: 'title', dialog: null, prompt: null, fridgeOpen: false, paused: false, carrying: null });
  };
  const on = (o: Overlay): string => `game-button la-tab${overlay === o ? ' is-on' : ''}`;
  return (
    <div className="la-screen" data-testid="pause">
      <div className="la-card la-pause">
        <div className="la-pause-side">
          <div className="la-title">Paused</div>
          <button type="button" className="game-button game-button--primary" data-testid="resume" onClick={() => setPaused(false)}>Resume</button>
          <button type="button" className={on('goals')} data-testid="tab-goals" onClick={tab('goals')}>Goals</button>
          <button type="button" className={on('settings')} data-testid="tab-settings" onClick={tab('settings')}>Settings</button>
          <button type="button" className={on('keys')} data-testid="tab-keys" onClick={tab('keys')}>Keys</button>
          <button type="button" className="game-button la-tab" data-testid="quit" onClick={quit}>Save and quit</button>
        </div>
        <div className="la-pause-main">
          {(overlay === 'pause' || overlay === 'goals') && <Goals />}
          {overlay === 'settings' && <SettingsPanel />}
          {overlay === 'keys' && <KeyList />}
        </div>
      </div>
    </div>
  );
}
