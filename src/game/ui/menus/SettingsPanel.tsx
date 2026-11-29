// Settings (docs/GAME_PLAN.md §2, §15; GAME_LANES LA 8): dress level (Bare only inside sessions, POV off there),
// quality, volume, mouse sensitivity, invert Y, Auto timing for the bar, tutorial hints, random events, whether she asks
// about going bare in a session. Saved at once.
import type { ReactNode } from 'react';
import type { LightingLook, QualityLevel, Settings } from '../../core/settings.ts';
import { withSetting } from '../../core/settings.ts';
import type { DressLevel } from '../../core/types.ts';
import { updateSettings } from '../logic/settingsUpdate.ts';
import { useLogic } from '../logic/store.ts';

function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="la-set-row">
      <div className="la-set-label">{label}{note && <div className="la-set-note">{note}</div>}</div>
      <div className="la-set-control">{children}</div>
    </div>
  );
}

function Choice<T extends string>({ value, options, onPick, id }: { value: T; options: ReadonlyArray<readonly [T, string]>; onPick: (v: T) => void; id: string }) {
  return (
    <div className="la-seg" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} data-testid={`set-${id}-${v}`}
          className={`la-seg-btn${v === value ? ' is-on' : ''}`} onClick={() => onPick(v)}>{label}</button>
      ))}
    </div>
  );
}

function Toggle({ on, onFlip, id }: { on: boolean; onFlip: (v: boolean) => void; id: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} data-testid={`set-${id}`} className={`la-toggle${on ? ' is-on' : ''}`} onClick={() => onFlip(!on)}>
      {on ? 'On' : 'Off'}
    </button>
  );
}

export function SettingsPanel() {
  const s = useLogic((x) => x.settings);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]): void => updateSettings(withSetting(s, k, v));
  return (
    <div className="la-settings" data-testid="settings">
      <Row label="Dress level" note="Bare only inside sessions, under the film cameras (POV off). Free roam stays dressed or in underwear.">
        <Choice<DressLevel> id="dress" value={s.dress} onPick={(v) => set('dress', v)} options={[['dressed', 'Dressed'], ['underwear', 'Underwear'], ['bare', 'Bare']]} />
      </Row>
      <Row label="Quality" note="Lower is faster on a laptop.">
        <Choice<QualityLevel> id="quality" value={s.quality} onPick={(v) => set('quality', v)} options={[['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]} />
      </Row>
      <Row label="Lighting" note="The house at night with the lamps on, or in daylight. Changes when the house loads (New game or Continue).">
        <Choice<LightingLook> id="lighting" value={s.lighting} onPick={(v) => set('lighting', v)} options={[['night', 'Night'], ['day', 'Day']]} />
      </Row>
      <Row label="Volume">
        <input type="range" min={0} max={1} step={0.05} value={s.volume} data-testid="set-volume" onChange={(e) => set('volume', Number(e.target.value))} />
        <span className="la-set-value">{Math.round(s.volume * 100)}%</span>
      </Row>
      <Row label="Mouse sensitivity">
        <input type="range" min={0.25} max={3} step={0.05} value={s.mouse} data-testid="set-mouse" onChange={(e) => set('mouse', Number(e.target.value))} />
        <span className="la-set-value">{s.mouse.toFixed(2)}×</span>
      </Row>
      <Row label="Invert Y"><Toggle id="invert" on={s.invertY} onFlip={(v) => set('invertY', v)} /></Row>
      <Row label="Auto timing" note="The bar times itself, for watching only."><Toggle id="auto" on={s.autoBar} onFlip={(v) => set('autoBar', v)} /></Row>
      <Row label="Tutorial hints"><Toggle id="hints" on={s.hints} onFlip={(v) => set('hints', v)} /></Row>
      <Row label="Random events" note="The girls' surprises in free roam."><Toggle id="events" on={s.events} onFlip={(v) => set('events', v)} /></Row>
      <Row label="Ask about going bare" note="In a session, once his stink passes 40, she asks if her underwear comes off (POV off while she is bare).">
        <Toggle id="ask-bare" on={s.askBare} onFlip={(v) => set('askBare', v)} />
      </Row>
    </div>
  );
}
