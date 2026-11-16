// Panel visibility (SPEC §20.1). Every editor panel can be collapsed: the left column (Outliner + Library), the
// Outliner inside it, Properties and the Timeline (its `timelineOpen` flag stays in the editor store). Focus view
// (Ctrl+\) hides them all so the scene fills the window, and restores the previous layout when toggled back.
// Fast view (follow-up #49): the scene, a play bar with the fart markers and a small inspector (a fart's settings, or a
// character's fart and body settings) instead of the left column, the timeline and Properties.
// Remembered per browser (localStorage), never in the project. A new panel adds its id here and a collapse control.
import { create } from 'zustand';
import { useEditor } from './editorStore.ts';

export interface PanelsShown {
  left: boolean;
  outliner: boolean;
  right: boolean;
}

interface LayoutState extends PanelsShown {
  /** The layout to restore when Focus view is turned off (null while not in Focus view). */
  beforeFocus: (PanelsShown & { timeline: boolean }) | null;
  /** Fast view on. */
  fast: boolean;
}

const STORAGE_KEY = 'ss.layout.v1';
const DEFAULTS: PanelsShown = { left: true, outliner: true, right: true };

function read(): PanelsShown & { fast: boolean } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<PanelsShown & { fast: boolean }>) : {};
    return {
      left: parsed.left ?? DEFAULTS.left,
      outliner: parsed.outliner ?? DEFAULTS.outliner,
      right: parsed.right ?? DEFAULTS.right,
      fast: parsed.fast === true,
    };
  } catch {
    return { ...DEFAULTS, fast: false };
  }
}

export const useLayout = create<LayoutState>()(() => ({ ...read(), beforeFocus: null }));

useLayout.subscribe(({ left, outliner, right, fast }) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ left, outliner, right, fast }));
  } catch {
    // Private mode or full storage: the layout just is not remembered.
  }
});

export const layout = {
  toggle(panel: keyof PanelsShown): void {
    useLayout.setState((s) => ({ [panel]: !s[panel], beforeFocus: null }));
  },
  toggleTimeline(): void {
    useEditor.setState((s) => ({ timelineOpen: !s.timelineOpen }));
    useLayout.setState({ beforeFocus: null });
  },
  /** Fast view on or off (the right panel comes back with it: it holds Fast view's inspector). */
  toggleFast(): void {
    if (useLayout.getState().beforeFocus) layout.toggleFocus();
    useLayout.setState((s) => ({ fast: !s.fast, right: true }));
  },
  /** Focus view: hide every panel, or bring back the layout from before. */
  toggleFocus(): void {
    const s = useLayout.getState();
    if (s.beforeFocus) {
      const { timeline, ...shown } = s.beforeFocus;
      useLayout.setState({ ...shown, beforeFocus: null });
      useEditor.setState({ timelineOpen: timeline });
      return;
    }
    const timeline = useEditor.getState().timelineOpen;
    useLayout.setState({ left: false, right: false, outliner: s.outliner, beforeFocus: { left: s.left, outliner: s.outliner, right: s.right, timeline } });
    useEditor.setState({ timelineOpen: false });
  },
};
