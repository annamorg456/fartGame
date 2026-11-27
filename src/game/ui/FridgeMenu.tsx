// The fridge (docs/GAME_PLAN.md §6): today's 4 to 6 foods; take one to give to Sophie. Her favourites are marked, the
// one she refuses too (she will not eat it). Number keys or click; Escape closes.
import { useEffect } from 'react';
import type { FoodId } from '../core/types.ts';
import { FOODS, SOPHIE_TASTE } from '../data/foods.ts';
import { useGame } from '../world/store.ts';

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
  if (!open) return null;
  return (
    <div className="fridge" data-testid="fridge">
      <div className="fridge-title">The fridge</div>
      {fridge.length === 0 && <div className="fridge-empty">Empty. It restocks in the morning.</div>}
      <div className="fridge-items">
        {fridge.map((id, i) => {
          const f = FOODS[id];
          const fav = SOPHIE_TASTE.favourites.includes(id);
          const no = SOPHIE_TASTE.refuses === id;
          return (
            <button key={`${id}-${i}`} type="button" className="fridge-item" data-testid={`food-${id}`} onClick={() => onTake(id)}>
              <span className="fridge-icon" aria-hidden>{f.icon}</span>
              <span className="fridge-name"><span className="hud-key">{i + 1}</span> {f.name}{fav ? ' ♥' : ''}{no ? ' ✕' : ''}</span>
              <span className="fridge-meta">+{f.gas} gas · ready in {f.readyMinutes >= 60 ? `${f.readyMinutes / 60} h` : `${f.readyMinutes} min`} · stink ×{f.stink}</span>
            </button>
          );
        })}
      </div>
      <div className="fridge-foot">♥ her favourite · ✕ she won't eat it · Esc to close</div>
    </div>
  );
}
