// The tutorial hints on screen (GAME_LANES LA 5): every half second, the next hint that fits (core/story/tutorial.ts)
// comes up; it goes when it is done or after its seconds, and is never shown again (the progress keeps it). Off in the
// settings.
import { HINT_SECONDS, HINTS, type HintWorld, nextHint } from '../../core/story/tutorial.ts';
import { game } from '../../world/store.ts';
import { logic } from './store.ts';

function world(): HintWorld | null {
  const g = game.get();
  const l = logic.get();
  const p = l.progress;
  if (!p || l.paused) return null;
  return { phase: g.phase, chapter: p.chapter, counts: p.counts, flags: p.flags, carrying: !!g.carrying, sniffPrompt: g.prompt?.kind === 'sniff' };
}

function markSeen(id: string): void {
  logic.patchProgress((p) => (p.hints.seen.includes(id) ? p : { ...p, hints: { seen: [...p.hints.seen, id] } }));
}

export function hintTick(now = performance.now()): void {
  const l = logic.get();
  const w = world();
  if (!l.settings.hints || !w) {
    if (l.hint && !l.settings.hints) logic.set({ hint: null });
    return;
  }
  const shown = l.hint;
  if (shown) {
    const h = HINTS.find((x) => x.id === shown.id);
    const expired = now - shown.since > HINT_SECONDS * 1000;
    if (!h || h.done(w) || expired || !h.when(w)) {
      markSeen(shown.id);
      logic.set({ hint: null });
    }
    return;
  }
  // Nothing over a dialog or a menu: the hint waits.
  if (game.get().dialog || game.get().fridgeOpen || l.overlay) return;
  const next = nextHint(w, l.progress?.hints.seen ?? []);
  if (next) logic.set({ hint: { id: next.id, text: next.text, since: now } });
}

export function installHints(): () => void {
  const id = setInterval(() => hintTick(), 500);
  return () => clearInterval(id);
}
