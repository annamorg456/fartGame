// The fridge (docs/GAME_PLAN.md §6): today's 4 to 6 foods; take one to give to one of the girls. For every girl at
// home it shows who loves a food (♥) and who refuses it (✕: she will not eat it). Number keys or click; Escape closes.
import { useEffect, useMemo } from 'react';
import type { GirlId } from '../core/contracts.ts';
import type { FoodId } from '../core/types.ts';
import { FOODS } from '../data/foods.ts';
import { GIRLS } from '../data/girls.ts';
import { roamWorld } from '../world/roam.ts';
import { useGame } from '../world/store.ts';

/** The girls at home now (Sophie when the world is not up). */
function homeGirls(): GirlId[] {
  const w = roamWorld();
  const ids = w ? w.household.present().map((g) => g.id) : [];
  return ids.length ? ids : ['sophie'];
}

export function FridgeMenu({ onTake }: { onTake: (food: FoodId) => void }) {
  const open = useGame((s) => s.fridgeOpen);
  const fridge = useGame((s) => s.save?.fridge ?? []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'Escape' || e.code === 'KeyE') {
        useGame.setState({ fridgeOpen: false });
        return;
      }
      const n = Number(e.key);
      const food = Number.isInteger(n) ? fridge[n - 1] : undefined;
      if (food) onTake(food);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, fridge, onTake]);
  // Who is home when the fridge opens (it changes rarely while it is open).
  const home = useMemo(() => (open ? homeGirls() : []), [open]);
  if (!open) return null;
  return (
    <div className="fridge" data-testid="fridge">
      <div className="fridge-title">The fridge</div>
      {fridge.length === 0 && <div className="fridge-empty">Empty. It restocks in the morning.</div>}
      <div className="fridge-items">
        {fridge.map((id, i) => {
          const f = FOODS[id];
          const fav = home.filter((g) => GIRLS[g].taste.favourites.includes(id)).map((g) => GIRLS[g].name);
          const no = home.filter((g) => GIRLS[g].taste.refuses === id).map((g) => GIRLS[g].name);
          return (
            <button key={`${id}-${i}`} type="button" className="fridge-item" data-testid={`food-${id}`} onClick={() => onTake(id)}>
              <span className="fridge-icon" aria-hidden>{f.icon}</span>
              <span className="fridge-name"><span className="hud-key">{i + 1}</span> {f.name}</span>
              {(fav.length > 0 || no.length > 0) && (
                <span className="fridge-taste">{fav.length > 0 && <span>♥ {fav.join(', ')}</span>}{no.length > 0 && <span className="fridge-no">✕ {no.join(', ')}</span>}</span>
              )}
              <span className="fridge-meta">+{f.gas} gas · ready in {f.readyMinutes >= 60 ? `${f.readyMinutes / 60} h` : `${f.readyMinutes} min`} · stink ×{f.stink}</span>
            </button>
          );
        })}
      </div>
      <div className="fridge-foot">♥ loves it · ✕ won't eat it · Esc to close</div>
    </div>
  );
}
