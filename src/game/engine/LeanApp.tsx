// The game's screen on the lean runtime: the canvas (drawn by the engine, src/game/engine/world.ts) with the screens
// both runtimes share on top: the title, the creator, free roam's HUD and the fridge, the dialog box, the session's
// bar and the result card, the game's own sounds. The house loads behind the title; New game or Continue waits for it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import type { FoodId } from '../core/types.ts';
import { FOODS } from '../data/foods.ts';
import { Creator, type CreatorResult } from '../ui/Creator.tsx';
import { DialogBox } from '../ui/DialogBox.tsx';
import { FreePlay } from '../ui/FreePlay.tsx';
import { FridgeMenu } from '../ui/FridgeMenu.tsx';
import { GameSound } from '../ui/GameSound.tsx';
import { Hud } from '../ui/Hud.tsx';
import { ResultCard } from '../ui/ResultCard.tsx';
import { SessionHud } from '../ui/SessionHud.tsx';
import { Title } from '../ui/Title.tsx';
import { Toast } from '../ui/Toast.tsx';
import { closeFreePlay, openFreePlay, useFreePlayUi } from '../world/freePlayUi.ts';
import { requestPointerLock } from '../world/input.ts';
import { writeSlot } from '../world/saveSlot.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game, useGame } from '../world/store.ts';
import { loadStats } from './assets.ts';
import { endSession, enterRoam, startCreator, updateCreator } from './flow.ts';
import { startFreePlay } from './freePlay.ts';
import { createWorld } from './world.ts';

const INITIAL: CreatorResult = { him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed' };

function takeFood(food: FoodId): void {
  game.set({ carrying: food, fridgeOpen: false });
  game.toast(`You took the ${FOODS[food].name.toLowerCase()}. Bring it to one of the girls (E).`);
}

/** The loading screen (the house, the cast, the programs' warm-up): files fetched and bytes. */
function LeanLoading() {
  const phase = useGame((s) => s.phase);
  const [, tick] = useState(0);
  useEffect(() => {
    if (phase !== 'loading') return;
    const t = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [phase]);
  if (phase !== 'loading') return null;
  return (
    <div className="game-screen game-loading" data-testid="loading">
      <div className="game-loading__title">Getting the house ready</div>
      <div className="game-loading__detail">{loadStats.files} files · {(loadStats.bytes / 1048576).toFixed(1)} MB</div>
    </div>
  );
}

export function LeanApp() {
  const host = useRef<HTMLDivElement>(null);
  const phase = useGame((s) => s.phase);
  const error = useGame((s) => s.error);
  const dialog = useGame((s) => s.dialog);
  const result = useSessionUi((s) => s.result);
  const picking = useFreePlayUi((s) => s.open);

  // The free play picker over free roam holds the world (and frees the mouse) until it closes.
  useEffect(() => {
    if (!picking || game.get().phase !== 'roam') return;
    game.set({ paused: true });
    document.exitPointerLock?.();
    return () => game.set({ paused: false });
  }, [picking]);

  useEffect(() => {
    if (!host.current) return;
    const w = createWorld(host.current);
    w.start();
    // The title first; the house, Sophie, her clips and the core sounds load behind it.
    if (game.get().phase === 'boot') game.set({ phase: 'title' });
    void w.loadHouse().catch((e: unknown) => game.set({ error: e instanceof Error ? e.message : String(e) }));
    const el = w.renderer.canvas;
    const onClick = (): void => {
      w.resumeAudio();
      if (game.get().phase === 'roam' && !game.get().dialog && !game.get().fridgeOpen) requestPointerLock(el);
    };
    el.addEventListener('click', onClick);
    return () => el.removeEventListener('click', onClick);
  }, []);

  const start = useCallback((r: CreatorResult) => {
    const save = newSave({ ...r, seed: (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0 });
    void writeSlot(save).then(() => enterRoam(save));
  }, []);

  return (
    <div className="game">
      <div className="game-viewport lean-viewport" ref={host} data-testid="game-viewport" />
      <LeanLoading />
      {phase === 'boot' && <div className="game-screen game-boot">Loading…</div>}
      {phase === 'title' && !picking && <Title onNew={() => void startCreator(INITIAL)} onContinue={(s) => void enterRoam(s)} onFreePlay={openFreePlay} />}
      {phase === 'creator' && <Creator initial={INITIAL} onChange={updateCreator} onStart={start} onBack={() => game.set({ phase: 'title' })} />}
      {phase === 'roam' && <Hud />}
      {phase === 'roam' && <FridgeMenu onTake={takeFood} />}
      {(phase === 'session' || phase === 'result') && <SessionHud />}
      {(phase === 'session' || phase === 'cutscene') && <Toast />}
      {phase === 'result' && result && <ResultCard result={result} onContinue={endSession} />}
      {dialog && <DialogBox />}
      {picking && (phase === 'title' || phase === 'roam') && <FreePlay onStart={(c) => void startFreePlay(c)} onBack={closeFreePlay} />}
      <GameSound />
      {error && <div className="game-error" role="alert">{error}</div>}
    </div>
  );
}
