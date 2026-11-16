// Where the style in effect comes from (ANIME2, SPEC §46.2): the project style (`render.style`, absent = Standard),
// the viewport style (editor state; Solid is always Standard, the fast editing view) and a render job's style (the
// dialogs' "Project style" or an explicit style). Pure, React-free.
import { isStyleId, type StyleId } from './registry.ts';

/** A render dialog's style choice: the project style or an explicit one (ANIME15 adds Both and Side by side). */
export type StyleChoice = 'project' | StyleId;
export const STYLE_CHOICES: readonly StyleChoice[] = ['project', 'standard', 'anime'];

/** The project style of a document's render settings (absent or unknown = Standard). */
export function projectStyleOf(render: { style?: StyleId | undefined } | undefined): StyleId {
  const style = render?.style;
  return isStyleId(style) ? style : 'standard';
}

/** The style the viewport draws: the chosen one, except Solid, which is always Standard. */
export function viewportStyle(mode: 'solid' | 'preview' | 'final', chosen: StyleId): StyleId {
  return mode === 'solid' ? 'standard' : chosen;
}

/** The style a render job draws with. */
export function jobStyle(choice: StyleChoice | undefined, project: StyleId): StyleId {
  return choice === undefined || choice === 'project' ? project : choice;
}
