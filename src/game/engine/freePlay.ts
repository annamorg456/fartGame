// Free play on the lean runtime (core/freeplay.ts; the user, 2026-11-29: "allow also freeplay, meaning choosing the
// scenario instead of always waiting for the game, of course it gives no progress"): a throwaway save (his look from
// the real save when there is one, the chosen tolerance, dress level and her gas), free play on (world/store.ts: no
// save written, nothing counted for the story), free roam, then the scenario at once. The HUD's Scenarios button picks
// another, Title leaves (the real save is untouched).
import { type FreePlayChoice } from '../core/freeplay.ts';
import { withGirl } from '../core/gas.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import { closeFreePlay, setLeaveHook } from '../world/freePlayUi.ts';
import { loadSlot } from '../world/saveSlot.ts';
import { game } from '../world/store.ts';
import { enterRoam, leaveRoam, roamNow, startSession } from './flow.ts';
import { BOX_REQUEST, HIDE_REQUEST } from './offers.ts';

/** Where he stands for the couch scenarios (in front of her seat, facing it; degrees). */
const AT_COUCH = { x: -5.1, z: 3.55, yaw: 180 };
/** A step back from the couch, so the Sniff cut scene has him walk in. */
const NEAR_COUCH = { x: -4.0, z: 4.0, yaw: 200 };
/** Seconds before her fart in the Sniff scenarios (the house in view first). */
const FART_AFTER = 1.6;

export async function startFreePlay(choice: FreePlayChoice): Promise<void> {
  closeFreePlay();
  const real = await loadSlot();
  const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
  const save = withGirl(newSave({ him: real?.him ?? DEFAULT_LOOK, tolerance: choice.tolerance, dress: choice.dress, seed }), 'sophie', (g) => ({ ...g, gas: choice.gas }));
  game.set({ freePlay: true, paused: false });
  setLeaveHook(leaveFreePlay);
  await enterRoam(save);
  const roam = roamNow();
  if (!roam || game.get().phase !== 'roam') return;
  const t = save.time;
  const fartSoon = (): void => {
    window.setTimeout(() => {
      if (game.get().phase === 'roam') roamNow()?.fartNow('strong');
    }, FART_AFTER * 1000);
  };
  switch (choice.scenario) {
    case 'facesit_floor':
      void startSession({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'], room: 'living' });
      break;
    case 'facesit_kitchen':
      // W6: the session where she is: she cooks, the floor face-sit on the kitchen floor (its lie-down cut scene first).
      roam.sophie.place('cook', t, 180);
      void startSession({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'], room: 'kitchen' });
      break;
    // W5: his head in the glass box in the bedroom; hide and seek, she finds him in the bedroom closet.
    case 'fart_box':
      void startSession(BOX_REQUEST);
      break;
    case 'hide_seek':
      void startSession(HIDE_REQUEST);
      break;
    case 'talk_storm':
      roam.sophie.place('tv', t, 180);
      roam.resume(AT_COUCH);
      game.toast('She is on the couch, loaded. Talk to her (E).', 4);
      break;
    case 'sniff_couch':
      roam.sophie.place('tv', t, 180);
      roam.resume(NEAR_COUCH);
      fartSoon();
      break;
    case 'sniff_stove':
      roam.sophie.place('cook', t, 180);
      fartSoon();
      break;
    default:
      game.toast('Free roam: she starts with the gas you set. Hold T to fast-forward.', 4);
      break;
  }
}

/** Back to the title from free play (nothing saved). */
function leaveFreePlay(): void {
  leaveRoam();
  setLeaveHook(null);
  game.set({ freePlay: false, fast: false, phase: 'title', save: null, prompt: null, dialog: null, carrying: null, fridgeOpen: false, paused: false });
}
