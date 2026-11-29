// Bedtime in free roam (W4, core/bedtime.ts): the lazy morning's offer (the night's is the director's ask_bedtime), her
// polite no when she has too little gas, and her line in the bed face-sit's intro (scene/bedIntroScene.ts) as she
// stands over him on the bed. {him} is his name.
import type { LinePools } from './types.ts';

export const BEDTIME_LINES: LinePools = {
  ask_lazy_morning: {
    any: [
      'Five more minutes? Get back under the duvet with me.',
      'Don\'t get up yet. It\'s warm under here. Well. It\'s about to be.',
      'Stay. Duvet over your head. Breakfast can wait.',
    ],
  },
  bed_climb: {
    any: [
      'Stay right there. Face on the pillow. I\'m coming down.',
      'Comfy? Good. Don\'t move a muscle.',
      'Sweet dreams, {him}. Well. Sweet-ish.',
    ],
  },
  bed_empty: {
    any: [
      'Not tonight. I\'m empty. Feed me tomorrow and we\'ll see.',
      'I\'ve got nothing left in me, {him}. Sleep. Tomorrow.',
      'Running on empty. Bring me something tasty first.',
    ],
  },
};
