// The bedroom in free roam on the lean runtime (core/bedroomCall.ts): E calls Sophie from anywhere in it (she walks over
// from where she is and asks what he wants), and beside the bed he can lie down: a nap until she has gas, and she is on
// him when he wakes. A pick starts that session (engine/flow.ts startSession). No React.
import { BEDROOM_SESSIONS, bedroomPrompt, canCome, napOver, napPosition } from '../core/bedroomCall.ts';
import type { PositionId, SessionOutcome, SessionRequest } from '../core/contracts.ts';
import { useDayEnd } from '../world/dayEndUi.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import type { LeanRoam } from './roam.ts';
import { leanWorld } from './world.ts';

export interface BedroomDeps {
  roam: () => LeanRoam | null;
  start: (req: SessionRequest) => Promise<SessionOutcome>;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** She has come when she is this near (m); from further than NEAR_ROOM she does not see him any more. */
const NEAR_ROOM = 4;
/** The screen stays dark over the nap's session as it loads (ms). */
const DOZE = 1300;

let lastNap: PositionId | null = null;

const inBedroom = (x: number, z: number): boolean => leanWorld()?.house?.roomAt(x, z, 0)?.id === 'bedroom';
const hisName = (): string => game.get().save?.him.name || 'You';

/** Free roam's E spot in the bedroom (engine/roam.ts `spots`; after the bed's own hours' spot). */
export function bedroomSpot(d: BedroomDeps): (at: { x: number; z: number }, time: number) => { label: string; use: () => void } | null {
  return (at, time) => {
    const roam = d.roam();
    // The tutorial stages its own; she is on her way already.
    if (!roam || roam.calm || roam.sophie.called || useDayEnd.getState().sleeping) return null;
    const p = bedroomPrompt(inBedroom(at.x, at.z), at.x, at.z, time);
    if (!p) return null;
    return { label: p.label, use: () => (p.place === 'call' ? callSophie(d) : lieDown(d)) };
  };
}

function lieDown(d: BedroomDeps): void {
  game.set({
    prompt: null,
    dialog: {
      speaker: hisName(), text: 'The bed looks good right now.',
      choices: [{ id: 'nap', label: 'Take a nap.' }, { id: 'call', label: 'Call Sophie.' }, { id: 'no', label: 'Not now.' }],
      onPick: (id) => {
        if (id === 'nap') void nap(d);
        else if (id === 'call') callSophie(d);
      },
    },
  });
}

/** "Sophie? Come here": she walks to him and asks; without gas she says so from where she is. */
export function callSophie(d: BedroomDeps): void {
  const roam = d.roam();
  const save = game.get().save;
  if (!roam || !save || roam.sophie.called) return;
  if (!canCome(save.girls.sophie)) {
    game.toast(`Sophie: "${lineFor('call_empty', 'sophie', 'I\'m empty! Feed me first.')}" (Or nap on the bed: she comes when she has gas.)`, 5);
    return;
  }
  const nav = leanWorld()?.house?.nav ?? null;
  const coming = roam.sophie.comeTo(nav, () => ({ x: roam.player.x, z: roam.player.z }), () => arrived(d, roam));
  game.toast(coming ? `${hisName()}: "Sophie? Come here a second." Sophie: "${lineFor('call_coming', 'sophie', 'Coming!')}"` : 'She\'s busy right now.', 3.5);
}

function arrived(d: BedroomDeps, roam: LeanRoam): void {
  const away = (): void => {
    const s = game.get().save;
    if (s) roam.sophie.leaveCall(leanWorld()?.house?.nav ?? null, s.time);
  };
  const p = roam.player;
  if (!inBedroom(p.x, p.z) || Math.hypot(p.x - roam.sophie.x, p.z - roam.sophie.z) > NEAR_ROOM || game.get().dialog) {
    game.toast('Sophie: "You call me and you\'re gone?"', 3);
    away();
    return;
  }
  game.set({
    prompt: null,
    dialog: {
      speaker: 'Sophie', text: lineFor('call_here', 'sophie', 'You called? What do you want?'),
      choices: [...BEDROOM_SESSIONS.map((s) => ({ id: s.id, label: s.label })), { id: 'no', label: 'Nothing. Sorry.' }],
      onPick: (id) => {
        const s = BEDROOM_SESSIONS.find((x) => x.id === id);
        if (s) void d.start(s.request);
        else away();
      },
    },
  });
}

/** He dozes off; the time passes until she has gas, and she is on him when he wakes. */
export async function nap(d: BedroomDeps): Promise<void> {
  let save = game.get().save;
  const roam = d.roam();
  if (!save || !roam || useDayEnd.getState().sleeping) return;
  useDayEnd.setState({ sleeping: true, card: { title: 'You doze off...', dark: true } });
  game.set({ prompt: null, dialog: null });
  await wait(DOZE);
  const over = napOver(game.get().save ?? save);
  save = over.save;
  const slept = over.minutes;
  game.set({ save });
  const long = slept >= 60 ? `${Math.floor(slept / 60)} h${slept % 60 ? ` ${slept % 60} min` : ''}` : `${slept} min`;
  if (!canCome(save.girls.sophie)) {
    useDayEnd.setState({ card: { title: 'You wake up.', sub: `${long} later. Nobody came.`, dark: true } });
    await wait(1500);
    useDayEnd.setState({ card: null, sleeping: false });
    game.toast('Sophie is empty and so is the fridge.', 4.5);
    return;
  }
  useDayEnd.setState({ card: { title: 'Something wakes you up...', sub: `${long} later`, dark: true } });
  await wait(900);
  const position = napPosition(lastNap, Math.random);
  lastNap = position;
  const session = d.start({ situation: 'bedtime', position, girls: ['sophie'] });
  // The dark lifts once her cut scene is on (or it did not start).
  for (let i = 0; i < 120 && game.get().phase === 'roam'; i++) await wait(100);
  useDayEnd.setState({ card: null, sleeping: false });
  await session;
}
