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
import { enterRoam, leaveRoam, playBedtime, roamNow, startSession } from './flow.ts';
import { playGame } from './games.ts';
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
  const fresh = withGirl(newSave({ him: real?.him ?? DEFAULT_LOOK, tolerance: choice.tolerance, dress: choice.dress, seed }), 'sophie', (g) => ({ ...g, gas: choice.gas }));
  // E2B: the board game and the duel's second girl starts with the same gas.
  const save = choice.scenario === 'board_game' || choice.scenario === 'duel' ? withGirl(fresh, 'kiki', (g) => ({ ...g, gas: choice.gas })) : fresh;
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
    case 'couch_sit':
      void startSession({ situation: 'movie_night', position: 'couch_sit', girls: ['sophie'] });
      break;
    case 'dinner_chair':
      void startSession({ situation: 'dinner', position: 'behind_chair', girls: ['sophie'] });
      break;
    // W4: bedtime on the bed (her face-sit, or under the duvet with her).
    case 'bed_facesit':
    case 'dutch_oven':
      void startSession({ situation: 'bedtime', position: choice.scenario, girls: ['sophie'] });
      break;
    // Bedtime's two nights.
    case 'bed_charger':
    case 'bed_pillow':
      game.patchSave((s) => ({ ...s, time: s.time + ((23 * 60 - (s.time % 1440) + 1440) % 1440) }));
      void playBedtime({ night: choice.scenario === 'bed_charger' ? 'charger' : 'pillow' });
      break;
    // E2B: the real sit on the bed, the seat box in the game room, the gas mask on the bed's edge.
    case 'real_sit':
      void startSession({ situation: 'bedtime', position: 'real_sit', girls: ['sophie'] });
      break;
    // E3A: the hip sniff on the living room floor.
    case 'hip_sniff':
      void startSession({ situation: 'passing_fart', position: 'hip_sniff', girls: ['sophie'] });
      break;
    case 'seat_box':
      void startSession({ situation: 'gaming', position: 'seat_box', girls: ['sophie'] });
      break;
    case 'gas_mask':
      void startSession({ situation: 'finale', position: 'gas_mask', girls: ['sophie'] });
      break;
    // E2B: the games (engine/games.ts): a session with its mode or a screen, then back to free roam.
    case 'contest':
    case 'guess_food':
    case 'sniff_rounds':
    case 'clinic':
    case 'roulette':
    case 'truth_dare':
      void playGame(choice.scenario, 'sophie');
      break;
    // E2B: the board game on faces (Luca beside you, a girl on each face) and the tolerance duel on the same stage.
    case 'board_game':
      void startSession({ situation: 'board_game', position: 'floor_facesit', girls: ['sophie', 'kiki'], guys: ['luca'] });
      break;
    case 'duel':
      void startSession({ situation: 'duel', position: 'floor_facesit', girls: ['sophie', 'kiki'], guys: ['luca'], mode: 'duel' });
      break;
    // W5: his head in the glass box in the bedroom; hide and seek, she finds him in the bedroom closet.
    case 'fours_couch':
      void startSession({ situation: 'want_more', position: 'all_fours', girls: ['sophie'], room: 'living' });
      break;
    case 'fours_wall':
      void startSession({ situation: 'want_more', position: 'all_fours', girls: ['sophie'], room: 'kitchen' });
      break;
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
    // E2A: two girls taking turns (Sophie first, Kiki watching from the couch, then they swap: engine/sessionTurns.ts).
    case 'two_girls':
      game.patchSave((s) => withGirl(s, 'kiki', (g) => ({ ...g, gas: choice.gas })));
      void startSession({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie', 'kiki'], room: 'living' });
      break;
    // All at once (engine/together.ts): two on the living room floor, three on the bed.
    case 'both_at_once':
      game.patchSave((s) => withGirl(s, 'kiki', (g) => ({ ...g, gas: choice.gas })));
      void startSession({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie', 'kiki'], room: 'living', together: true });
      break;
    case 'three_at_once':
      game.patchSave((s) => ['kiki', 'elena', 'maya'].reduce((v, id) => withGirl(v, id as 'kiki', (g) => ({ ...g, gas: choice.gas })), s));
      void startSession({ situation: 'bedtime', position: 'bed_facesit', girls: ['kiki', 'elena', 'maya'], together: true });
      break;
    // E2A: the friends in the house, loaded, at their activities (the household's own days from here).
    case 'friends_over': {
      game.patchSave((s) => ['kiki', 'elena', 'maya'].reduce((v, id) => withGirl(v, id as 'kiki', (g) => ({ ...g, gas: choice.gas })), s));
      const h = roam.girls.household;
      const w = (): ReturnType<typeof h.world> => h.world();
      const spots: Array<['kiki' | 'elena' | 'maya', 'tv' | 'wash_up' | 'read' | 'window']> = [['kiki', 'tv'], ['elena', 'wash_up'], ['maya', 'window']];
      for (const [id, activity] of spots) {
        void h.ensure(id).then((g) => {
          if (g && !g.present) g.settle(w(), activity, t + 120);
        });
      }
      game.toast('Your friends are over. Talk to them (E), feed them, sniff (F).', 4.5);
      break;
    }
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
