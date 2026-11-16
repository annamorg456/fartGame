// Editor state (SPEC §4.1): selection, tool, panel state, dialogs. Not saved, not undoable.
import { create, useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { docs, type DocState } from '../document/store.ts';
import type { Id } from '../document/types.ts';
import type { PlacementValues } from '../interaction/attachment/model.ts';

export type Tool = 'select' | 'translate' | 'rotate' | 'scale';
/** ATT1: the gizmo of an attached character moves/turns in attachment space or in world space (SPEC §33.2). */
export type GizmoSpace = 'attachment' | 'world';
export type LibraryTab = 'templates' | 'characters' | 'rooms' | 'props' | 'pranks' | 'sounds' | 'imported';
/** BODY2: `back` frames the selection from behind its first item (Body tab "Back view"). */
export type FocusView = 'keep' | 'back';

export type Dialog =
  | { kind: 'restore'; savedAt: string; projectName: string }
  | { kind: 'error'; title: string; message: string; details?: string[] }
  | {
    kind: 'confirm'; title: string; message: string; confirmLabel: string; onConfirm: () => void;
    /** LGT1: an optional third button (e.g. "Keep my edits"). */
    secondaryLabel?: string; onSecondary?: () => void;
  }
  | { kind: 'credits' }
  /** PERF9: the viewport performance settings (SPEC §45.9). */
  | { kind: 'performance' }
  /** B15: Render image (SPEC §13.1). */
  | { kind: 'renderImage' }
  /** R1: Render video (SPEC §27); `preview` starts a Draft preview render of the play range right away. */
  | { kind: 'renderVideo'; preview?: boolean }
  /** B17: the bone mapping of an imported rigged model (SPEC §12), opened for one of its characters or from the library. */
  | { kind: 'boneMapping'; importId: Id; characterId?: Id };

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
  /** B16: lines shown in the toast's details popover (missing files, parse errors). */
  details?: string[];
}

export interface EditorState {
  selection: Id[];
  tool: Tool;
  snap: boolean;
  /** B12 (SPEC §11.1): moved props land on the floor or a furniture top under them. Default on. */
  floorSnap: boolean;
  libraryTab: LibraryTab;
  timelineOpen: boolean;
  /** Bumped by "Focus" (F): the viewport frames the selection (or everything). */
  focusRequest: number;
  /** BODY2: how the next focus turns the view: keep the direction, or look at the selected character from behind. */
  focusView: FocusView;
  /** Name of the folder the project is saved in (Chromium folder save), or null. */
  folderName: string | null;
  saving: boolean;
  dialog: Dialog | null;
  toast: Toast | null;
  /** B9: the viewport waits for a click to pick a point (look-at target of these characters). */
  pick: { kind: 'lookAt'; ids: Id[] } | null;
  gizmoSpace: GizmoSpace;
  /** ATT1: Copy / Paste placement (relative values, SPEC §33.2). */
  placementClipboard: PlacementValues | null;
  /** B10 debug: draw every character's body proxy capsules (SPEC §28.3). */
  showCapsules: boolean;
  /** B10 (SPEC §8.2): free anchors near the dragged character's pelvis, nearest first; the first is hot. */
  snapHighlights: { characterId: Id; anchors: SnapHighlight[] } | null;
  /** S1: stack anchors highlighted while a character is dragged onto another one (the first is hot). */
  stackHighlights: { characterId: Id; anchors: StackHighlight[] } | null;
  /** S1: the pose choice after a drop onto a stack anchor ("Sit on belly" / "Lie on top"), at the cursor. */
  stackChoice: StackChoice | null;
  /** B12: the open viewport context menu (screen position + what was right-clicked). */
  contextMenu: ContextMenuState | null;
  /** B12: Outliner rows whose children are collapsed. */
  outlinerCollapsed: Id[];
  /** C1 (SPEC §25.2): the camera the viewport looks through (C), or null for the editor view. */
  lookThrough: Id | null;
  /** C3 (SPEC §26.1): the scene-camera view: looking through follows the camera track (switches at the cuts). */
  sceneView: boolean;
  /** C1: look-through overlays (SPEC §25.2), each toggleable. */
  overlays: CameraOverlays;
  /** C1: "Set view to camera" requests (the viewport moves the editor view to that camera's pose). */
  viewRequest: { cameraId: Id; n: number } | null;
  /** HOUSE1 (SPEC §47.3): "Go to" a room of the house: the editor view moves to this pose (world coordinates). */
  poseRequest: { position: [number, number, number]; target: [number, number, number]; n: number } | null;
}

export interface CameraOverlays {
  /** Dims everything outside the camera's export-aspect frame. */
  safeFrame: boolean;
  /** Action safe (93 %) and title safe (90 %) rectangles. */
  safeAreas: boolean;
  thirds: boolean;
  centerCross: boolean;
}

/** What a viewport right-click hit (SPEC §11.1, B12 context-menu framework). */
export interface ContextMenuState {
  x: number;
  y: number;
  /** The entity under the cursor, or null (empty space, room shell). */
  targetId: Id | null;
  targetKind: 'character' | 'prop' | 'camera' | 'light' | 'emitter' | 'blanket' | 'room' | 'empty';
  /** World point under the cursor (null when nothing was hit). */
  point: [number, number, number] | null;
}

/** One highlighted anchor while a character is dragged (world placement, for the overlay). */
export interface SnapHighlight {
  key: string;
  label: string;
  position: [number, number, number];
  forward: [number, number, number];
  type: string;
}

/** S1: one highlighted stack anchor on a character's body (world point, surface normal, facing). */
export interface StackHighlight {
  key: string;
  label: string;
  position: [number, number, number];
  normal: [number, number, number];
  forward: [number, number, number];
}

/** S1: the poses offered after a stack drop; the character is already snapped with `current`. */
export interface StackChoice {
  characterId: Id;
  x: number;
  y: number;
  title: string;
  current: string;
  options: Array<{ pose: string; label: string }>;
}

export const useEditor = create<EditorState>()(() => ({
  selection: [],
  tool: 'translate',
  snap: false,
  floorSnap: true,
  // B13 (SPEC §2): the Library opens on Templates.
  libraryTab: 'templates',
  // B14: the timeline is open by default now that it works.
  timelineOpen: true,
  focusRequest: 0,
  focusView: 'keep',
  folderName: null,
  saving: false,
  dialog: null,
  toast: null,
  pick: null,
  gizmoSpace: 'attachment',
  placementClipboard: null,
  showCapsules: false,
  snapHighlights: null,
  stackHighlights: null,
  stackChoice: null,
  contextMenu: null,
  outlinerCollapsed: [],
  lookThrough: null,
  sceneView: false,
  overlays: { safeFrame: true, safeAreas: false, thirds: false, centerCross: false },
  viewRequest: null,
  poseRequest: null,
}));

// C3: leaving the camera view (any way: Esc, F, a template, a deleted camera) also leaves the scene-camera view.
useEditor.subscribe((s, prev) => {
  if (s.sceneView && s.lookThrough === null && prev.lookThrough !== null) useEditor.setState({ sceneView: false });
});

export const editor = {
  get: useEditor.getState,
  set: useEditor.setState,
  select(ids: Id[]): void {
    useEditor.setState({ selection: ids });
  },
  toggleSelected(id: Id): void {
    const { selection } = useEditor.getState();
    useEditor.setState({ selection: selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id] });
  },
  setTool(tool: Tool): void {
    useEditor.setState({ tool });
  },
  /** Focus (F) frames from the editor view: it also leaves a camera view (C1; the rig restores the view first). */
  requestFocus(view: FocusView = 'keep'): void {
    useEditor.setState((s) => ({ focusRequest: s.focusRequest + 1, focusView: view, lookThrough: null }));
  },
  /** HOUSE1: moves the editor view to a pose (leaves a camera view first, like Focus). */
  requestPose(position: [number, number, number], target: [number, number, number]): void {
    useEditor.setState((s) => ({ poseRequest: { position, target, n: (s.poseRequest?.n ?? 0) + 1 }, lookThrough: null }));
  },
  toast(text: string, tone: Toast['tone'] = 'info', details?: string[]): void {
    useEditor.setState((s) => ({ toast: { id: (s.toast?.id ?? 0) + 1, text, tone, ...(details?.length ? { details } : {}) } }));
  },
  showError(title: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    const details = (error as { details?: string[] }).details;
    useEditor.setState({ dialog: { kind: 'error', title, message, details } });
  },
  closeDialog(): void {
    useEditor.setState({ dialog: null });
  },
  startPick(pick: NonNullable<EditorState['pick']>): void {
    useEditor.setState({ pick });
  },
  cancelPick(): void {
    useEditor.setState({ pick: null });
  },
  openContextMenu(menu: ContextMenuState): void {
    useEditor.setState({ contextMenu: menu });
  },
  closeContextMenu(): void {
    useEditor.setState({ contextMenu: null });
  },
  toggleCollapsed(id: Id): void {
    const { outlinerCollapsed } = useEditor.getState();
    useEditor.setState({
      outlinerCollapsed: outlinerCollapsed.includes(id) ? outlinerCollapsed.filter((c) => c !== id) : [...outlinerCollapsed, id],
    });
  },
};

/** React hook over the document store. */
export function useDoc<T>(selector: (state: DocState) => T): T {
  return useStore(docs.store, selector);
}

/**
 * PERF8: a document selector compared shallowly (an array or object of stable references or primitives), so a panel
 * re-renders only when what it lists changes, not on every document change. Never return `s.doc` or
 * `s.doc.entities` from `useDoc`: select the entity by id, a string key, or use this.
 */
export function useDocShallow<T>(selector: (state: DocState) => T): T {
  return useStore(docs.store, useShallow(selector));
}
