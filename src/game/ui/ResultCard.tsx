// The result card (docs/GAME_PLAN.md §7.3): how many farts, how many deadly, the longest run, the time to faint, the
// best hit, her mood, a new record. Or "He survived... for now." when she ran out of gas first.
import { useEffect } from 'react';
import { HITS } from '../core/stink.ts';
import { TOLERANCES } from '../core/stink.ts';
import type { SessionResult } from '../core/session.ts';
import { useGame } from '../world/store.ts';

const KIND_NAMES: Record<string, string> = {
  puff: 'a puff', squeak: 'a squeak', sputter: 'a sputter', wet: 'a wet one', silent: 'a silent one', long: 'a long one', deadly: 'a deadly rumble',
};

export function ResultCard({ result, onContinue }: { result: SessionResult; onContinue: () => void }) {
  const save = useGame((s) => s.save);
  const r = result.record;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyE') onContinue();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onContinue]);
  const fainted = result.outcome === 'fainted';
  return (
    <div className="result" data-testid="result-card">
      <div className="result-title">{fainted ? 'PASSED OUT' : 'He survived… for now.'}</div>
      {!fainted && <div className="result-sub">Sophie ran out of gas. Feed her and try again.</div>}
      <div className="result-grid">
        <span>Farts</span><strong>{r.farts}</strong>
        <span>Deadly</span><strong>{r.deadly}</strong>
        <span>Longest run</span><strong>{r.longestRun}</strong>
        {fainted && r.faintAt !== null && <><span>Time to faint</span><strong>{Math.round(r.faintAt)} s</strong></>}
        <span>Best hit</span><strong>{r.bestZone ? `${HITS[r.bestZone].label} · ${KIND_NAMES[r.bestKind ?? ''] ?? ''}` : '—'}</strong>
        <span>Sophie's mood</span><strong>{Math.round(result.moodBefore)} → {Math.round(result.moodAfter)}</strong>
        {save && <><span>Tolerance</span><strong>{TOLERANCES[save.tolerance].label}</strong></>}
        {save && <><span>Record</span><strong>{save.records[save.tolerance] ?? 0} farts{result.newRecord ? ' · NEW!' : ''}</strong></>}
      </div>
      <button type="button" className="game-button game-button--primary" data-testid="result-continue" onClick={onContinue}>Continue</button>
    </div>
  );
}
