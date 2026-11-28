// The game's own sounds and transitions on screen (GAME_BATCHES S3.6): the music loop for the title and free roam
// (out for cut scenes, talk scenes and sessions), a click for every button and dialog pick, a soft ping for a new
// line, a tone per bar hit, the faint's sting, a jingle for a new chapter, the menu opening and closing; and a short
// fade through black when the game moves between free roam and a scene (the document swaps under it).
import { useEffect } from 'react';
import { create } from 'zustand';
import { mixer } from '../../app/audioActions.ts';
import { music } from '../audio/music.ts';
import { hitSound, uiSound } from '../audio/uiSounds.ts';
import { useSessionUi } from '../world/sessionRun.ts';
import { useGame } from '../world/store.ts';
import { useLogic } from './logic/store.ts';

const MUSIC_PHASES = new Set(['title', 'creator', 'roam']);

const isScene = (p: string): boolean => p === 'cutscene' || p === 'session';
/** Free roam to a scene, back, and after a session's card: a fade through black. */
const fades = (from: string, to: string): boolean => (from === 'roam' && isScene(to)) || (isScene(from) && to === 'roam') || (from === 'result' && to === 'roam');
const useFade = create<{ n: number }>()(() => ({ n: 0 }));

export function GameSound() {
  useEffect(() => {
    const offs: Array<() => void> = [];
    // Browsers start audio on a gesture: every press resumes the context (cheap when it already runs).
    const resume = (): void => {
      mixer.context();
      const g = useGame.getState();
      music.set(MUSIC_PHASES.has(g.phase) && !g.paused);
    };
    const onClick = (e: MouseEvent): void => {
      if (e.target instanceof Element && e.target.closest('button')) uiSound('click');
    };
    const onKey = (e: KeyboardEvent): void => {
      if (useGame.getState().dialog && /^Digit[1-9]$/.test(e.code)) uiSound('click');
    };
    window.addEventListener('pointerdown', resume, true);
    window.addEventListener('keydown', resume, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    offs.push(() => {
      window.removeEventListener('pointerdown', resume, true);
      window.removeEventListener('keydown', resume, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
    });
    offs.push(useGame.subscribe((s, p) => {
      if (s.phase !== p.phase || s.paused !== p.paused) music.set(MUSIC_PHASES.has(s.phase) && !s.paused);
      if (s.phase !== p.phase && fades(p.phase, s.phase)) useFade.setState({ n: useFade.getState().n + 1 });
      if (s.dialog && s.dialog !== p.dialog && s.dialog.text !== p.dialog?.text) uiSound('line');
    }));
    offs.push(useSessionUi.subscribe((s, p) => {
      if (s.farts > p.farts && s.lastHit) hitSound(s.lastHit);
      if (s.passedOut && !p.passedOut) uiSound('faint');
    }));
    offs.push(useLogic.subscribe((s, p) => {
      if (s.banner && s.banner !== p.banner) uiSound('chapter');
      if (s.overlay && !p.overlay) uiSound('open');
      else if (!s.overlay && p.overlay) uiSound('close');
    }));
    return () => {
      for (const off of offs) off();
      music.set(false);
    };
  }, []);
  return <PhaseFade />;
}

/** A short fade through black between free roam and a scene (both ways) and after a session's card. */
function PhaseFade() {
  const n = useFade((s) => s.n);
  return n ? <div key={n} className="phase-fade" aria-hidden /> : null;
}
