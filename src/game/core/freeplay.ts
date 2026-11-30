// Free play (the user, 2026-11-29: "allow also freeplay, meaning choosing the scenario instead of always waiting for the
// game, of course it gives no progress"): the scenarios a player can start straight away, with his tolerance, the
// dress level and her starting gas. Nothing is saved and nothing counts for the story (world/store.ts `freePlay`).
// `ready` marks what the lean runtime can stage today; the rest are listed for the update (E2 sets them ready as it
// ports each position). Pure data.
import type { DressLevel, ToleranceId } from './types.ts';

export type ScenarioId =
  | 'facesit_floor' | 'facesit_kitchen' | 'talk_storm' | 'sniff_couch' | 'sniff_stove' | 'roam_loaded'
  | 'couch_sit' | 'bed_facesit' | 'dutch_oven' | 'fart_box' | 'seat_box' | 'dinner_chair' | 'hide_seek' | 'board_game'
  | 'gas_mask' | 'duel' | 'contest' | 'guess_food' | 'two_girls'
  // E2A: the friends over (free roam with Kiki, Elena and Maya in the house).
  | 'friends_over'
  // All fours on the floor (the film's hide and seek pose), against the couch or the kitchen wall.
  | 'fours_couch' | 'fours_wall'
  // E2B: the real sit on the bed; E3A: the hip sniff; the games played on their screens.
  // All the girls on him at once (engine/together.ts).
  | 'both_at_once' | 'three_at_once'
  // Bedtime's two nights (engine/bedScene.ts).
  | 'bed_charger' | 'bed_pillow'
  | 'real_sit' | 'hip_sniff' | 'sniff_rounds' | 'clinic' | 'roulette' | 'truth_dare';

export type ScenarioGroup = 'Sessions' | 'Moments' | 'Games';

export interface Scenario {
  id: ScenarioId;
  group: ScenarioGroup;
  title: string;
  detail: string;
  /** The lean runtime can stage it now. */
  ready: boolean;
}

export const SCENARIOS: readonly Scenario[] = [
  { id: 'facesit_floor', group: 'Sessions', title: 'Face-sit on the floor', detail: 'Sophie sits on your face on the living room rug. The bar, until you pass out.', ready: true },
  { id: 'facesit_kitchen', group: 'Sessions', title: 'Face-sit on the kitchen floor', detail: 'Right where she cooks: you lie down on the kitchen floor and she sits on your face.', ready: true },
  { id: 'couch_sit', group: 'Sessions', title: 'Real sit on the couch', detail: 'Movie night: your head on the couch, her full weight on it.', ready: true },
  { id: 'bed_facesit', group: 'Sessions', title: 'Face-sit on the bed', detail: 'Bedtime: she climbs over you.', ready: true },
  { id: 'dutch_oven', group: 'Sessions', title: 'Dutch oven', detail: 'Under the duvet with her.', ready: true },
  { id: 'bed_charger', group: 'Sessions', title: 'Bedtime: the charger', detail: 'In bed she sends you under the blankets to look for her charger. There is no charger.', ready: true },
  { id: 'bed_pillow', group: 'Sessions', title: 'Bedtime: your pillow', detail: 'You lie down beside her; your pillow is her butt.', ready: true },
  { id: 'real_sit', group: 'Sessions', title: 'Real sit on the bed', detail: 'Across the bed, your head at its edge: she sits on your face like on a seat.', ready: true },
  { id: 'fours_couch', group: 'Sessions', title: 'All fours, against the couch', detail: 'You half sit against the couch; she backs up into your face on all fours.', ready: true },
  { id: 'fours_wall', group: 'Sessions', title: 'All fours, against the kitchen wall', detail: 'Your back to the kitchen wall, nowhere to go; she backs up on all fours.', ready: true },
  { id: 'fart_box', group: 'Sessions', title: 'The fart box', detail: 'Your head in the glass box. Weaker, but it builds up.', ready: true },
  { id: 'seat_box', group: 'Sessions', title: 'Seat box', detail: 'In the game room: your head in the seat box under her chair, your wrists cuffed under the bench.', ready: true },
  { id: 'dinner_chair', group: 'Sessions', title: 'Behind her chair at dinner', detail: 'She eats at the table, you are on all fours behind her chair.', ready: true },
  { id: 'hide_seek', group: 'Sessions', title: 'Hide and seek: the closet', detail: 'She finds you in the closet. On all fours.', ready: true },
  { id: 'hip_sniff', group: 'Sessions', title: 'Hip sniff', detail: 'On your knees behind her in the living room, your face at her hips.', ready: true },
  { id: 'two_girls', group: 'Sessions', title: 'Two girls, taking turns', detail: 'Sophie and Kiki on the rug: two farts each, then the other takes over. The one waiting watches from the couch.', ready: true },
  { id: 'both_at_once', group: 'Sessions', title: 'Two girls, both at once', detail: 'Sophie and Kiki squat on your face together, butt to butt. Every press is both of them.', ready: true },
  { id: 'three_at_once', group: 'Sessions', title: 'Three girls, all at once', detail: 'On the bed: Kiki and Elena on your face, Maya bent over it. Every press is all three.', ready: true },
  { id: 'talk_storm', group: 'Moments', title: 'Talk to her: a storm coming', detail: 'She sits on the couch, loaded. Talk to her (E) and she gets up to fart.', ready: true },
  { id: 'sniff_couch', group: 'Moments', title: 'Sniff: the couch', detail: 'She gets up from the couch and lets one go. Sniff it (F).', ready: true },
  { id: 'sniff_stove', group: 'Moments', title: 'Sniff: cooking at the stove', detail: 'She farts while she cooks. Sniff it (F).', ready: true },
  { id: 'friends_over', group: 'Moments', title: 'Friends over', detail: 'Kiki, Elena and Maya are here, all loaded with the gas you set. Sniff whoever lets one go (F), or talk to them (E).', ready: true },
  { id: 'roam_loaded', group: 'Moments', title: 'Free roam, fully loaded', detail: 'The house as usual, but she starts with all the gas you set.', ready: true },
  { id: 'board_game', group: 'Games', title: 'Board game on faces', detail: 'You and Luca end to end on the floor, a girl on each face, taking turns.', ready: true },
  { id: 'gas_mask', group: 'Games', title: 'The gas mask', detail: 'The finale: you on the edge of the bed in the mask, the hose on her hips.', ready: true },
  { id: 'duel', group: 'Games', title: 'Tolerance duel', detail: 'You and Luca side by side, a girl on each. Who passes out first?', ready: true },
  { id: 'contest', group: 'Games', title: 'Contest training', detail: 'Three girls, two acts each on your face; then you rate each.', ready: true },
  { id: 'guess_food', group: 'Games', title: 'Guess what I ate', detail: 'One on your face, then guess what she ate.', ready: true },
  { id: 'sniff_rounds', group: 'Games', title: 'Sniff rounds', detail: 'Blindfolded: who farted?', ready: true },
  { id: 'clinic', group: 'Games', title: 'The smell clinic', detail: 'Breathing tests: deep or shallow. Train your tolerance.', ready: true },
  { id: 'roulette', group: 'Games', title: 'Box roulette', detail: 'Three boxes, one of them loaded. Pick one.', ready: true },
  { id: 'truth_dare', group: 'Games', title: 'Truth or dare', detail: 'Three rounds of truths and dares.', ready: true },
];

export interface FreePlayChoice {
  scenario: ScenarioId;
  tolerance: ToleranceId;
  dress: DressLevel;
  /** Her gas at the start (0 to 100). */
  gas: number;
}

export const DEFAULT_CHOICE: FreePlayChoice = { scenario: 'facesit_floor', tolerance: 'average', dress: 'dressed', gas: 100 };

export const scenarioOf = (id: ScenarioId): Scenario => SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0]!;

/** A choice made valid: a ready scenario (else the first ready one) and the gas within 0 to 100. */
export function validChoice(c: FreePlayChoice): FreePlayChoice {
  const ready = scenarioOf(c.scenario).ready ? c.scenario : SCENARIOS.find((s) => s.ready)!.id;
  return { ...c, scenario: ready, gas: Math.max(0, Math.min(100, Math.round(c.gas))) };
}
