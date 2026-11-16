// Prop and hand-prop tracks (follow-up #45, SPEC §49.3): a prop shown or hidden over time (`prop.visible`, step 0/1;
// the viewport applies it to the prop's root and the prank props follow it: the worn gas mask with its hose and end,
// held spray cans, the leash), and a character's hand prop over time (`character.handProp`, step: the index into
// HAND_PROP_CHOICES, so Auto, None, Phone, Book, Lipstick, Brush). The rows are built by rows.ts like every param row
// (a prop's row only once it has keys).
import { HAND_PROP_CHOICES } from '../../attach/HandPropSlot.ts';
import type { TimelineParam } from '../params.ts';

export const PROP_VISIBLE_PARAM = 'prop.visible';
export const HAND_PROP_PARAM = 'character.handProp';

/** The index a hand prop choice is keyed as (unknown: Auto). */
export const handPropIndex = (choice: string): number => Math.max(0, (HAND_PROP_CHOICES as readonly string[]).indexOf(choice));

export const PROP_PARAMS: readonly TimelineParam[] = [
  {
    id: PROP_VISIBLE_PARAM, label: 'Visible', entity: 'prop', unit: '', interp: 'step',
    get: (e) => (e.kind === 'prop' ? (e.visible ? 1 : 0) : null),
    set: (e, v) => {
      if (e.kind === 'prop') e.visible = v >= 0.5;
    },
  },
  {
    id: HAND_PROP_PARAM, label: 'Hand prop', entity: 'character', unit: '', interp: 'step',
    get: (e) => (e.kind === 'character' ? handPropIndex(e.pose.handProp) : null),
    set: (e, v) => {
      if (e.kind !== 'character' || !Number.isFinite(v)) return;
      e.pose.handProp = HAND_PROP_CHOICES[Math.min(HAND_PROP_CHOICES.length - 1, Math.max(0, Math.round(v)))] ?? 'auto';
    },
  },
];
