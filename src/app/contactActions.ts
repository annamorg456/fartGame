// Contact scan and Fix clipping (SPEC §41, CLIP1). Scan: the scene is stepped through the range at 30 Hz with the
// Contact fix layer bypassed (viewport/contacts/scanHost.ts), every frame's penetrations are measured (snapshot.ts,
// interaction/contacts/scan.ts) and merged into spans for the Contacts list, the timeline marks and the overlay.
// Fix clipping: the same pass also solves each frame (solve.ts), the corrections are eased and capped (smooth.ts) and
// turned into keys (layer.ts); a verify pass replays the scene with the new keys previewed and lists what is left; then
// every character's layer is written in one command (one undo step). Time-sliced (about 30 ms of work per frame) with
// a progress bar, cancellable. Re-run is Fix clipping for one character over its layer's range.
// CLIP2: "Keep contacts fixed" (`live`) re-runs Fix clipping over the changed range after an edit (liveContactFix.ts).
import { create } from 'zustand';
import { setContactFix, patchContactFix } from '../document/commands/contactFix.ts';
import { docs } from '../document/store.ts';
import type { Id } from '../document/types.ts';
import { nextFrame } from '../export/offlineRenderer.ts';
import { type ContactFixLayer, type ContactIssue, keysFromFrames, mergeRun } from '../interaction/contacts/layer.ts';
import { type ContactSpan, describeSpan, frameHits, type Hit, mergeSpans } from '../interaction/contacts/scan.ts';
import { smoothCorrections } from '../interaction/contacts/smooth.ts';
import { type FrameCorrection, solveFrame, type Unresolved } from '../interaction/contacts/solve.ts';
import { contactFixState } from '../viewport/contacts/applyContactFix.ts';
import { scanHost } from '../viewport/contacts/scanHost.ts';
import { type LiveFrame, measureFrame, sceneObstacles } from '../viewport/contacts/snapshot.ts';
import { editor } from './editorStore.ts';
import { playback } from './playback.ts';
import { sceneAtPlayhead } from './timelineActions.ts';

/** Scan rate (SPEC §41). */
export const SCAN_HZ = 30;
const SLICE_MS = 30;
/** Frames run at the start time first so crossfades and ramps settle as in playback. */
const PRE_ROLL = 6;

export type ContactWho = 'selected' | 'all';
export type ContactRange = 'all' | 'inout';

export interface ContactsState {
  running: { phase: 'scan' | 'fix' | 'verify'; progress: number } | null;
  /** The last scan or fix result (fix: what is left). */
  spans: ContactSpan[];
  /** Characters and range the spans cover; null before any scan. */
  scanned: { ids: Id[]; range: [number, number]; fixed: boolean } | null;
  overlay: boolean;
  who: ContactWho;
  range: ContactRange;
  /** CLIP2: keep contacts fixed (re-fix the changed range a moment after each animation edit). */
  live: boolean;
}

export const useContacts = create<ContactsState>()(() => ({
  running: null, spans: [], scanned: null, overlay: false, who: 'selected', range: 'all', live: false,
}));

let cancelled = false;

export const cancelContacts = (): void => {
  cancelled = true;
};

const doc = () => docs.store.getState().doc;

/** The characters a run covers: the selected ones (all when none is selected) or all. */
export function contactScope(who: ContactWho): Id[] {
  const d = doc();
  const all = d.order.filter((id) => d.entities[id]?.kind === 'character' && d.entities[id]?.visible);
  if (who === 'all') return all;
  const selected = editor.get().selection.filter((id) => d.entities[id]?.kind === 'character');
  return selected.length ? selected : all;
}

/** The scene-time range a run covers: the whole timeline or the in/out range. */
export function contactRange(range: ContactRange): [number, number] {
  const tl = doc().timeline;
  if (range === 'inout' && tl.inOut) return [Math.max(0, Math.min(tl.inOut[0], tl.duration)), Math.max(0, Math.min(tl.inOut[1], tl.duration))];
  return [0, tl.duration];
}

/** Sample times over a range at 30 Hz (the end included). */
export function sampleTimes(range: [number, number], hz = SCAN_HZ): number[] {
  const [a, b] = range;
  const n = Math.max(0, Math.floor((b - a) * hz + 1e-6));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(Math.round((a + i / hz) * 1e6) / 1e6);
  if (out.length && b - (out[out.length - 1] ?? b) > 1e-4) out.push(b);
  return out;
}

/** Steps the scene through `times`; false when cancelled or the viewport is gone. */
async function sweep(ids: readonly Id[], times: readonly number[], phase: 'scan' | 'fix' | 'verify', onFrame: (t: number, frame: LiveFrame) => void): Promise<boolean> {
  const host = scanHost();
  if (!host) {
    editor.toast('The viewport is not ready', 'error');
    return false;
  }
  const scope = new Set(ids);
  useContacts.setState({ running: { phase, progress: 0 } });
  host.begin();
  try {
    const first = times[0] ?? 0;
    for (let i = 0; i < PRE_ROLL; i++) host.step(first, 1 / SCAN_HZ);
    let slice = performance.now();
    for (let i = 0; i < times.length; i++) {
      const t = times[i] ?? 0;
      host.step(t, 1 / SCAN_HZ);
      const scene = sceneAtPlayhead();
      onFrame(t, measureFrame(scene, scope, sceneObstacles(scene)));
      if (performance.now() - slice > SLICE_MS) {
        useContacts.setState({ running: { phase, progress: (i + 1) / times.length } });
        await nextFrame();
        slice = performance.now();
        if (cancelled) return false;
      }
    }
    return true;
  } finally {
    host.end();
  }
}

function begin(): boolean {
  if (useContacts.getState().running) return false;
  cancelled = false;
  return true;
}

function finish(): void {
  contactFixState.bypass = false;
  contactFixState.preview.clear();
  useContacts.setState({ running: null });
}

/** Scans the chosen characters over the chosen range and lists every penetration. */
export async function scanContacts(): Promise<void> {
  if (!begin()) return;
  const { who, range: which } = useContacts.getState();
  const ids = contactScope(who);
  const range = contactRange(which);
  if (ids.length === 0) {
    editor.toast('No characters to scan', 'error');
    return;
  }
  const frames: Array<{ t: number; hits: Hit[] }> = [];
  contactFixState.bypass = true;
  try {
    const done = await sweep(ids, sampleTimes(range), 'scan', (t, frame) => frames.push({ t, hits: frameHits(frame.input) }));
    if (!done) {
      editor.toast('Scan cancelled');
      return;
    }
    const spans = mergeSpans(frames, 1 / SCAN_HZ);
    useContacts.setState({ spans, scanned: { ids, range, fixed: false } });
    const hard = spans.filter((s) => !s.soft).length;
    editor.toast(spans.length === 0 ? 'No clipping found' : `${spans.length} contact${spans.length === 1 ? '' : 's'} found (${hard} to fix)`);
  } finally {
    finish();
  }
}

const nameOf = (id: Id): string => {
  const e = doc().entities[id];
  return e?.kind === 'character' ? e.name : 'Character';
};

/** The issue text of a span: "Mateo's right hand into Couch · 4 cm" (no time). */
const issueText = (span: ContactSpan): string => describeSpan(span, nameOf(span.characterId)).replace(/^[^·]*· /, '');

export interface FixOptions {
  /** No toasts (the live re-fix runs in the background). */
  quiet?: boolean;
  /** Fold the result into the latest undo step (the edit that asked for it). */
  merge?: boolean;
  /** Checked right before writing the result: false drops it (the live re-fix after an undo meanwhile). */
  stillWanted?: () => boolean;
}

/**
 * Fix clipping for `ids` (default: the chosen scope) over `range` (default: the chosen range). One undo step (or, with
 * `merge`, part of the latest one). Resolves false when it did not run (another run going, nothing to fix, cancelled).
 */
export async function fixClipping(ids?: Id[], range?: [number, number], label = 'Fix clipping', options: FixOptions = {}): Promise<boolean> {
  if (!begin()) return false;
  const toast: typeof editor.toast = (...args) => {
    if (!options.quiet) editor.toast(...args);
  };
  const state = useContacts.getState();
  const scope = ids ?? contactScope(state.who);
  const span = range ?? contactRange(state.range);
  if (scope.length === 0) {
    toast('No characters to fix', 'error');
    return false;
  }
  const times = sampleTimes(span);
  const corrections = new Map<Id, FrameCorrection[]>(scope.map((id) => [id, []]));
  const unsolved: Array<{ t: number; item: Unresolved }> = [];
  try {
    // 1. Measure the animation itself and solve every frame.
    contactFixState.bypass = true;
    const solved = await sweep(scope, times, 'fix', (t, frame) => {
      const hits = frameHits(frame.input);
      for (const id of scope) {
        const pose = frame.poses.get(id);
        const list = corrections.get(id);
        if (!list) continue;
        if (!pose) {
          list.push({ root: [0, 0, 0], bones: {} });
          continue;
        }
        const result = solveFrame(hits.filter((h) => h.characterId === id), pose);
        list.push(result.correction);
        for (const item of result.unresolved) unsolved.push({ t, item });
      }
    });
    if (!solved) {
      toast('Fix clipping cancelled');
      return false;
    }
    // 2. Ease, cap and key the corrections; preview them.
    const layers = new Map<Id, ContactFixLayer>();
    for (const id of scope) {
      const smoothed = smoothCorrections(corrections.get(id) ?? [], 1 / SCAN_HZ);
      const keys = keysFromFrames(times, smoothed);
      const layer = mergeRun(doc().timeline.tracks[id]?.contactFix, keys, [], span);
      layers.set(id, layer);
      contactFixState.preview.set(id, layer);
    }
    // 3. Replay with the new keys and list what is left.
    contactFixState.bypass = false;
    const after: Array<{ t: number; hits: Hit[] }> = [];
    const verified = await sweep(scope, times, 'verify', (t, frame) => after.push({ t, hits: frameHits(frame.input).filter((h) => !h.absorbed) }));
    if (!verified) {
      toast('Fix clipping cancelled');
      return false;
    }
    const left = mergeSpans(after, 1 / SCAN_HZ);
    const reasonOf = (s: ContactSpan): string => {
      const found = unsolved.find(({ t, item }) => item.hit.characterId === s.characterId && item.hit.proxyId === s.proxyId
        && t >= s.start - 0.05 && t <= s.end + 0.05);
      return found?.item.reason ?? 'still overlapping after the fix: adjust the animation or the placement';
    };
    const out: Record<Id, ContactFixLayer | null> = {};
    for (const id of scope) {
      const layer = layers.get(id);
      if (!layer) continue;
      const issues: ContactIssue[] = left.filter((s) => s.characterId === id)
        .map((s) => ({ start: s.start, end: s.end, text: issueText(s), reason: reasonOf(s) }));
      const merged = mergeRun(doc().timeline.tracks[id]?.contactFix, layer.keys.filter((k) => k.t >= span[0] - 1e-6 && k.t <= span[1] + 1e-6), issues, span);
      const hadLayer = !!doc().timeline.tracks[id]?.contactFix;
      out[id] = merged.keys.length === 0 && merged.unresolved.length === 0 && !hadLayer ? null : merged;
    }
    contactFixState.preview.clear();
    if (options.stillWanted && !options.stillWanted()) return false;
    if (Object.values(out).some((l) => l !== null)) docs.dispatch(setContactFix, { layers: out, label }, { merge: options.merge });
    useContacts.setState({ spans: left, scanned: { ids: scope, range: span, fixed: true } });
    toast(left.length === 0 ? 'Clipping fixed' : `Fixed what could be fixed; ${left.length} contact${left.length === 1 ? '' : 's'} left`);
    return true;
  } finally {
    finish();
  }
}

/** Re-run: Fix clipping again for one character over its layer's range (after the animation changed). */
export function rerunContactFix(id: Id): Promise<boolean> {
  const layer = doc().timeline.tracks[id]?.contactFix;
  return fixClipping([id], layer ? layer.range : undefined, 'Re-run contact fix');
}

export function removeContactFix(ids: Id[]): void {
  docs.dispatch(setContactFix, { layers: Object.fromEntries(ids.map((id) => [id, null])), label: 'Remove contact fix' });
}

export function setContactFixEnabled(ids: Id[], enabled: boolean): void {
  docs.dispatch(patchContactFix, { ids, enabled });
}

export function setContactFixStrength(ids: Id[], strength: number): void {
  docs.dispatch(patchContactFix, { ids, strength });
}

/** Clicking a listed contact: the playhead goes to its deepest moment. */
export function jumpToContact(span: Pick<ContactSpan, 'peak'> | Pick<ContactIssue, 'start'>): void {
  playback.pause();
  playback.seek('peak' in span ? span.peak : span.start);
}
