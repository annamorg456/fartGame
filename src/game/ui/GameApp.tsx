// The game's screen: the 3D view (mounted once the asset list is in, and kept for the whole game) with the screens of
// the current phase on top: the title (New game, Continue, Settings), the creator, free roam's HUD with the dialog box
// and the fridge, the session's bar, the result card; and lane LA's overlays (hints, the chapter banner, escalation
// questions, the pause menu, the phone, the request games), with LA's runtime (the story, the director) installed once.
import './logic.css';
import { useCallback, useEffect, useState } from 'react';
import { useAssets } from '../../app/assets.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import type { FoodId, SaveState } from '../core/types.ts';
import { startCreator, updateCreator } from '../world/creator.ts';
import { startSniff } from '../world/cutscene.ts';
import { enterRoam } from '../world/flow.ts';
import { setInteractHooks, takeFood } from '../world/interact.ts';
import { roamWorld } from '../world/roam.ts';
import { loadSlot, writeSlot } from '../world/saveSlot.ts';
import { endSession } from '../world/sessionFlow.ts';
import { useSessionUi } from '../world/sessionRun.ts';
import { game, useGame } from '../world/store.ts';
import { talkToSophie } from '../world/talk.ts';
import { WorldDriver } from '../world/WorldDriver.tsx';
import { Creator, type CreatorResult } from './Creator.tsx';
import { DialogBox } from './DialogBox.tsx';
import { FridgeMenu } from './FridgeMenu.tsx';
import { GameLoading } from './GameLoading.tsx';
import { GameViewport } from './GameViewport.tsx';
import { Hud } from './Hud.tsx';
import { ResultCard } from './ResultCard.tsx';
import { SessionHud } from './SessionHud.tsx';
import { LogicOverlays } from './LogicOverlays.tsx';
import { installLogic } from './logic/runtime.ts';
import { SettingsPanel } from './menus/SettingsPanel.tsx';
import { KeyList } from './menus/KeyList.tsx';

/** How long she eats (s). */
const EAT_SECONDS = 6;

setInteractHooks({
  sniff: () => void startSniff(),
  eat: (_food: FoodId) => {
    const w = roamWorld();
    if (w) w.sophie.eat(w.ctx(), 'clip.eat_hand_to_mouth', EAT_SECONDS);
  },
  talk: () => talkToSophie(),
});

const INITIAL: CreatorResult = { him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed' };

export function GameApp() {
  const registry = useAssets((s) => s.registry);
  const assetError = useAssets((s) => s.error);
  const phase = useGame((s) => s.phase);
  const error = useGame((s) => s.error);
  const dialog = useGame((s) => s.dialog);
  const result = useSessionUi((s) => s.result);

  useEffect(() => {
    if (registry && phase === 'boot') useGame.setState({ phase: 'title' });
  }, [registry, phase]);
  useEffect(() => {
    const off = installLogic();
    if (import.meta.env.DEV) void import('../dev/logicHooks.ts').then((m) => m.installLogicHooks());
    return off;
  }, []);

  const start = useCallback((r: CreatorResult) => {
    const save = newSave({ ...r, seed: (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0 });
    void writeSlot(save).then(() => enterRoam(save));
  }, []);
  const onTake = useCallback((food: FoodId) => takeFood(food), []);

  return (
    <div className="game">
      {registry && <GameViewport><WorldDriver /></GameViewport>}
      <GameLoading />
      {phase === 'boot' && <div className="game-screen game-boot">Loading…</div>}
      {phase === 'title' && <Title onNew={() => void startCreator(INITIAL)} onContinue={(s) => void enterRoam(s)} />}
      {phase === 'creator' && <Creator initial={INITIAL} onChange={updateCreator} onStart={start} onBack={() => game.set({ phase: 'title' })} />}
      {phase === 'roam' && <Hud />}
      {phase === 'roam' && <FridgeMenu onTake={onTake} />}
      {(phase === 'session' || phase === 'result') && <SessionHud />}
      {phase === 'result' && result && <ResultCard result={result} onContinue={endSession} />}
      {dialog && <DialogBox />}
      <LogicOverlays />
      {(error ?? assetError) && <div className="game-error" role="alert">{error ?? assetError}</div>}
    </div>
  );
}

function Title({ onNew, onContinue }: { onNew: () => void; onContinue: (s: SaveState) => void }) {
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
        <button type="button" className="game-button" data-testid="title-settings" onClick={() => setPanel('settings')}>Settings</button>
      </div>
      {panel && (
        <div className="la-screen" data-testid="title-panel">
          <div className="la-card la-title-settings">
            <div className="la-row">
              <button type="button" className={`game-button la-tab${panel === 'settings' ? ' is-on' : ''}`} onClick={() => setPanel('settings')}>Settings</button>
              <button type="button" className={`game-button la-tab${panel === 'keys' ? ' is-on' : ''}`} data-testid="title-keys" onClick={() => setPanel('keys')}>Keys</button>
              <button type="button" className="game-button game-button--primary" data-testid="title-panel-close" onClick={() => setPanel(null)}>Back</button>
            </div>
            {panel === 'settings' ? <SettingsPanel /> : <KeyList />}
          </div>
        </div>
      )}
      <p className="game-small">For adults (18+). Everyone in the game is 20 to 26. Silly, never mean.</p>
    </div>
  );
}
