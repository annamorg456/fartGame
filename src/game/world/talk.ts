// Talking to Sophie (docs/GAME_PLAN.md §4.1, the one S1 dialog): a line that fits her gas and mood, two to three
// choices; the answers are small (a mood lift once in a while, what she likes to eat).
import { withGirl } from '../core/gas.ts';
import { FOODS, SOPHIE_TASTE } from '../data/foods.ts';
import { game } from './store.ts';

let lastCompliment = -999;

export function talkToSophie(): void {
  const save = game.get().save;
  if (!save) return;
  const s = save.girls.sophie;
  const text = s.gas >= 45
    ? "I'm so full. Something's brewing in there... don't look at me like that."
    : s.mood >= 70
      ? 'Hey you. Feed me something good and maybe I will make it worth your while.'
      : "I'm a bit bored. And hungry. Mostly hungry.";
  const likes = SOPHIE_TASTE.favourites.map((f) => FOODS[f].name.toLowerCase()).join(' or ');
  game.set({
    dialog: {
      speaker: 'Sophie',
      text,
      choices: [
        { id: 'food', label: 'What do you feel like eating?' },
        { id: 'nice', label: 'You look nice today.' },
        { id: 'bye', label: 'Later.' },
      ],
      onPick: (id) => {
        if (id === 'food') {
          game.set({
            dialog: {
              speaker: 'Sophie', text: `${likes[0]!.toUpperCase()}${likes.slice(1)}. Never ${FOODS[SOPHIE_TASTE.refuses].name.toLowerCase()}. The fridge is right there.`,
              choices: [{ id: 'ok', label: 'On it.' }], onPick: () => undefined,
            },
          });
        } else if (id === 'nice') {
          const now = game.get().save?.time ?? 0;
          const lifted = now - lastCompliment > 120;
          if (lifted) {
            lastCompliment = now;
            game.patchSave((v) => withGirl(v, 'sophie', (g) => ({ ...g, mood: Math.min(100, g.mood + 4) })));
          }
          game.set({
            dialog: {
              speaker: 'Sophie', text: lifted ? 'Smooth. Keep talking like that.' : 'You said that already. Still nice, though.',
              choices: [{ id: 'ok', label: 'Smirk back.' }], onPick: () => undefined,
            },
          });
        }
      },
    },
  });
}
