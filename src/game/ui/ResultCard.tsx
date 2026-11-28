// The result card (docs/GAME_PLAN.md §7.3): how many farts, how many deadly, the longest run, the time to faint, the
// best hit (with its replay: the session's timeline sought back to it, the same cuts and sounds), every girl's mood, a
// new record. Or "He survived... for now." when the girls ran out of gas first. The tolerance duel adds who passed out
// first.
import { Fragment, useEffect, useState } from 'react';
import { playback } from '../../app/playback.ts';
import { HITS } from '../core/stink.ts';
import { TOLERANCES } from '../core/stink.ts';
import type { SessionResult } from '../core/session.ts';
import { GIRLS } from '../data/girls.ts';
import { useSessionUi } from '../world/sessionRun.ts';
import { useGame } from '../world/store.ts';

const KIND_NAMES: Record<string, string> = {
  puff: 'a puff', squeak: 'a squeak', sputter: 'a sputter', wet: 'a wet one', silent: 'a silent one', long: 'a long one', deadly: 'a deadly rumble',
};

/** The replay starts a little before the best fart (her face, the setup) and ends after his answer. */
const REPLAY_BEFORE = 1.3;
const REPLAY_SECONDS = 5.6;

export function ResultCard({ result, onContinue }: { result: SessionResult; onContinue: () => void }) {
  const save = useGame((s) => s.save);
  const r = result.record;
  const [replaying, setReplaying] = useState(false);
  const rival = useSessionUi((s) => s.rival?.name ?? 'He');
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!replaying && (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyE')) onContinue();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onContinue, replaying]);
  const bestAt = r.bestAt;
  const replay = (): void => {
    if (bestAt === null || replaying) return;
    setReplaying(true);
    playback.seek(Math.max(0, bestAt - REPLAY_BEFORE));
    playback.play();
    window.setTimeout(() => {
      playback.pause();
      setReplaying(false);
    }, REPLAY_SECONDS * 1000);
  };
  if (replaying) return <div className="result-replay" data-testid="result-replay">Replay · the best hit</div>;
  const fainted = result.outcome === 'fainted';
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
      <div className="result-buttons">
        {bestAt !== null && <button type="button" className="game-button" data-testid="result-replay-button" onClick={replay}>Replay the best hit</button>}
        <button type="button" className="game-button game-button--primary" data-testid="result-continue" onClick={onContinue}>Continue</button>
      </div>
    </div>
  );
}
