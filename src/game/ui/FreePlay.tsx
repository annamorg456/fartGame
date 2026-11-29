// The free play picker (the user, 2026-11-29: "allow also freeplay, meaning choosing the scenario instead of always
// waiting for the game, of course it gives no progress"): the scenarios (core/freeplay.ts; the ones the update still
// has to port are shown but off), his tolerance, the dress level and her gas at the start. Start runs it; nothing is
// saved and nothing counts for the story.
import { SCENARIOS, type FreePlayChoice, type ScenarioGroup, validChoice } from '../core/freeplay.ts';
import { TOLERANCE_IDS, TOLERANCES } from '../core/stink.ts';
import type { DressLevel } from '../core/types.ts';
import { useFreePlayUi } from '../world/freePlayUi.ts';

const DRESS: ReadonlyArray<[DressLevel, string]> = [['dressed', 'Dressed'], ['underwear', 'Underwear'], ['bare', 'Bare (sessions, POV off)']];
const GROUPS: readonly ScenarioGroup[] = ['Sessions', 'Moments', 'Games'];

export function FreePlay({ onStart, onBack }: { onStart: (c: FreePlayChoice) => void; onBack: () => void }) {
  const c = useFreePlayUi((s) => s.choice);
  // Each pick changes only its own field (two quick picks never undo each other).
  const set = (p: Partial<FreePlayChoice>): void => useFreePlayUi.setState((st) => ({ choice: { ...st.choice, ...p } }));
  return (
    <div className="game-screen game-freeplay" data-testid="freeplay">
      <div className="game-panel game-freeplay-list">
        <h2 className="game-panel-title">Free play</h2>
        <p className="game-freeplay-note">Pick a scenario and start it now. Nothing is saved and nothing counts for the story.</p>
        {GROUPS.map((g) => (
          <div key={g} className="game-freeplay-group">
            <div className="game-row-label">{g}</div>
            {SCENARIOS.filter((s) => s.group === g).map((s) => (
              <button key={s.id} type="button" disabled={!s.ready} data-testid={`fp-${s.id}`}
                className={`game-tol game-freeplay-item${c.scenario === s.id ? ' is-on' : ''}`} onClick={() => set({ scenario: s.id })}>
                <strong>{s.title}</strong>
                {!s.ready && <span className="game-freeplay-soon">after the update</span>}
                <small>{s.detail}</small>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="game-panel game-panel--right">
        <h2 className="game-panel-title">How much can you take?</h2>
        <div className="game-tolerance">
          {TOLERANCE_IDS.map((id) => (
            <button key={id} type="button" className={`game-tol${c.tolerance === id ? ' is-on' : ''}`} onClick={() => set({ tolerance: id })}>
              <strong>{TOLERANCES[id].label}</strong>
              <span className="game-tol-meter">{TOLERANCES[id].meter}</span>
            </button>
          ))}
        </div>
        <h2 className="game-panel-title">Dress level</h2>
        <div className="game-dress">
          {DRESS.map(([id, label]) => (
            <button key={id} type="button" className={`game-tol${c.dress === id ? ' is-on' : ''}`} onClick={() => set({ dress: id })}>
              <strong>{label}</strong>
            </button>
          ))}
        </div>
        <h2 className="game-panel-title">Her gas at the start: {c.gas}</h2>
        <input type="range" min={0} max={100} step={5} value={c.gas} className="game-freeplay-gas" data-testid="fp-gas"
          onChange={(e) => set({ gas: Number(e.target.value) })} />
        <div className="game-creator-actions">
          <button type="button" className="game-button" onClick={onBack}>Back</button>
          <button type="button" className="game-button game-button--primary" data-testid="fp-start" onClick={() => onStart(validChoice(useFreePlayUi.getState().choice))}>Start</button>
        </div>
      </div>
    </div>
  );
}
