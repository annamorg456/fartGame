// The result card (docs/GAME_PLAN.md §7.3): how many farts, how many deadly, the longest run, the time to faint, the
// best hit, every girl's mood, a new record. Or "He survived... for now." when the girls ran out of gas first. The
// tolerance duel adds who passed out first.
import { Fragment, useEffect } from 'react';
import { HITS } from '../core/stink.ts';
import { TOLERANCES } from '../core/stink.ts';
import type { SessionResult } from '../core/session.ts';
import { GIRLS } from '../data/girls.ts';
import { useSessionUi } from '../world/sessionRun.ts';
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
  const rival = useSessionUi((s) => s.rival?.name ?? 'He');
  const moods = result.moods?.length ? result.moods : [{ id: 'sophie' as const, before: result.moodBefore, after: result.moodAfter }];
  const names = moods.map((m) => GIRLS[m.id].name);
  const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  const duel = result.duel === 'won' ? `${rival} passed out first. You win the duel.` : result.duel === 'lost' ? `You passed out first. ${rival} wins the duel.`
    : result.duel === 'draw' ? 'A draw: neither of you lasted better.' : null;
  return (
    <div className="result" data-testid="result-card">
      <div className="result-title">{result.duel === 'won' ? 'YOU WIN' : fainted ? 'PASSED OUT' : 'He survived… for now.'}</div>
      {duel && <div className="result-sub" data-testid="result-duel">{duel}</div>}
      {!fainted && !result.duel && <div className="result-sub">{who} ran out of gas. Feed {names.length > 1 ? 'them' : 'her'} and try again.</div>}
      <div className="result-grid">
        <span>Farts</span><strong>{r.farts}</strong>
        <span>Deadly</span><strong>{r.deadly}</strong>
        <span>Longest run</span><strong>{r.longestRun}</strong>
        {fainted && r.faintAt !== null && <><span>Time to faint</span><strong>{Math.round(r.faintAt)} s</strong></>}
        <span>Best hit</span><strong>{r.bestZone ? `${HITS[r.bestZone].label} · ${KIND_NAMES[r.bestKind ?? ''] ?? ''}` : '—'}</strong>
        {moods.map((m) => (
          <Fragment key={m.id}><span>{GIRLS[m.id].name}'s mood</span><strong>{Math.round(m.before)} → {Math.round(m.after)}</strong></Fragment>
        ))}
        {save && <><span>Tolerance</span><strong>{TOLERANCES[save.tolerance].label}</strong></>}
        {save && <><span>Record</span><strong>{save.records[save.tolerance] ?? 0} farts{result.newRecord ? ' · NEW!' : ''}</strong></>}
      </div>
      <button type="button" className="game-button game-button--primary" data-testid="result-continue" onClick={onContinue}>Continue</button>
    </div>
  );
}
