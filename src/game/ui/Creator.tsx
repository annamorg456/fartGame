// New game (docs/GAME_PLAN.md §3): his name and look (one of four faces, a short cut and its colour, a body type, his
// underwear and its colour; light skin and brown eyes are fixed), his tolerance (five levels) and the dress level. The
// 3D view behind shows him as he is picked (world/creator.ts keeps the document in step).
import { useState } from 'react';
import { TOLERANCE_IDS, TOLERANCES } from '../core/stink.ts';
import type { BodyType, DressLevel, HairCut, HisLook, ToleranceId, Underwear } from '../core/types.ts';
import { HAIR_COLORS, UNDERWEAR_COLORS } from '../data/hisLook.ts';

export interface CreatorResult {
  him: HisLook;
  tolerance: ToleranceId;
  dress: DressLevel;
}

const BODIES: ReadonlyArray<[BodyType, string]> = [['normal', 'Normal'], ['skinny', 'Skinny'], ['built', 'Built'], ['fit', 'Fit']];
const CUTS: ReadonlyArray<[HairCut, string]> = [['short', 'Short'], ['side_part', 'Side part']];
const UNDERWEAR: ReadonlyArray<[Underwear, string]> = [['boxer_briefs', 'Boxer briefs'], ['trunks', 'Trunks'], ['briefs', 'Briefs']];
const DRESS: ReadonlyArray<[DressLevel, string, string]> = [
  ['dressed', 'Dressed', 'Shorts, sweatpants, jeans. POV on everywhere.'],
  ['underwear', 'Underwear', 'Underwear everywhere. POV on everywhere.'],
  ['bare', 'Bare', 'Only inside sessions, under the film cameras, POV off. Free roam stays in underwear.'],
];

export function Creator({ initial, onChange, onStart, onBack, startLabel = 'Start' }: {
  initial: CreatorResult;
  onChange: (r: CreatorResult) => void;
  onStart: (r: CreatorResult) => void;
  onBack: () => void;
  /** The Start button's words ("Start the tutorial" when the tutorial comes first). */
  startLabel?: string;
}) {
  const [r, setR] = useState<CreatorResult>(initial);
  const set = (next: CreatorResult): void => {
    setR(next);
    onChange(next);
  };
  const him = (patch: Partial<HisLook>): void => set({ ...r, him: { ...r.him, ...patch } });
  return (
    <div className="game-creator" data-testid="creator">
      <div className="game-panel">
        <h2 className="game-panel-title">Who are you?</h2>
        <label className="game-field">
          <span>Name</span>
          <input className="game-input" value={r.him.name} maxLength={16} data-testid="creator-name"
            onChange={(e) => him({ name: e.target.value })} />
        </label>
        <Row label="Face">
          {[0, 1, 2, 3].map((i) => <Choice key={i} on={r.him.face === i} onClick={() => him({ face: i })}>{`Face ${i + 1}`}</Choice>)}
        </Row>
        <Row label="Hair">
          {CUTS.map(([id, label]) => <Choice key={id} on={r.him.hair === id} onClick={() => him({ hair: id })}>{label}</Choice>)}
        </Row>
        <Row label="Hair colour">
          {HAIR_COLORS.map((c) => <Swatch key={c} color={c} on={r.him.hairColor === c} onClick={() => him({ hairColor: c })} />)}
        </Row>
        <Row label="Body">
          {BODIES.map(([id, label]) => <Choice key={id} on={r.him.body === id} onClick={() => him({ body: id })}>{label}</Choice>)}
        </Row>
        <Row label="Underwear">
          {UNDERWEAR.map(([id, label]) => <Choice key={id} on={r.him.underwear === id} onClick={() => him({ underwear: id })}>{label}</Choice>)}
        </Row>
        <Row label="Colour">
          {UNDERWEAR_COLORS.map((c) => <Swatch key={c} color={c} on={r.him.underwearColor === c} onClick={() => him({ underwearColor: c })} />)}
        </Row>
      </div>
      <div className="game-panel game-panel--right">
        <h2 className="game-panel-title">How much can you take?</h2>
        <div className="game-tolerance">
          {TOLERANCE_IDS.map((id) => (
            <button key={id} type="button" className={`game-tol${r.tolerance === id ? ' is-on' : ''}`} data-testid={`tol-${id}`}
              onClick={() => set({ ...r, tolerance: id })}>
              <strong>{TOLERANCES[id].label}</strong>
              <span className="game-tol-meter">{TOLERANCES[id].meter}</span>
              <small>{TOLERANCES[id].feel}</small>
            </button>
          ))}
        </div>
        <h2 className="game-panel-title">Dress level</h2>
        <div className="game-dress">
          {DRESS.map(([id, label, note]) => (
            <button key={id} type="button" className={`game-tol${r.dress === id ? ' is-on' : ''}`} data-testid={`dress-${id}`}
              onClick={() => set({ ...r, dress: id })}>
              <strong>{label}</strong>
              <small>{note}</small>
            </button>
          ))}
        </div>
        <div className="game-creator-actions">
          <button type="button" className="game-button" onClick={onBack}>Back</button>
          <button type="button" className="game-button game-button--primary" data-testid="creator-start" onClick={() => onStart(r)}>{startLabel}</button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="game-row">
      <span className="game-row-label">{label}</span>
      <div className="game-row-items">{children}</div>
    </div>
  );
}

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={`game-choice${on ? ' is-on' : ''}`} onClick={onClick}>{children}</button>;
}

function Swatch({ color, on, onClick }: { color: string; on: boolean; onClick: () => void }) {
  return <button type="button" aria-label={color} className={`game-swatch${on ? ' is-on' : ''}`} style={{ background: color }} onClick={onClick} />;
}
