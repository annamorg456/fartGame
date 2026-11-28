// The phone's delivery app (docs/GAME_PLAN.md §6, §15.3; chapter 2 on): the pick of the day and three more, no money,
// two orders a day; an order lands in the fridge after 45 game minutes. P or Esc closes it; number keys order.
import { useEffect } from 'react';
import { dayOf } from '../../core/clock.ts';
import { DELIVERY_MINUTES, ORDERS_PER_DAY, phoneMenu } from '../../core/day.ts';
import { bump, count } from '../../core/progress.ts';
import type { FoodId } from '../../core/types.ts';
import { FOODS } from '../../data/foods.ts';
import { game, useGame } from '../../world/store.ts';
import { logic, useLogic } from '../logic/store.ts';

function order(food: FoodId): void {
  const save = game.get().save;
  const p = logic.get().progress;
  if (!save || !p) return;
  const day = dayOf(save.time);
  if (count(p, `phone_day:${day}`) >= ORDERS_PER_DAY) return;
  logic.set({ deliveries: [...logic.get().deliveries, { food, at: save.time + DELIVERY_MINUTES }] });
  logic.patchProgress((x) => bump(x, 'phone_order', `phone_day:${day}`));
  game.toast(`Ordered: ${FOODS[food].name}. It arrives in ${DELIVERY_MINUTES} minutes.`, 3);
}

export function PhoneApp() {
  const open = useLogic((s) => s.overlay === 'phone');
  const progress = useLogic((s) => s.progress);
  const deliveries = useLogic((s) => s.deliveries);
  const save = useGame((s) => s.save);
  const day = save ? dayOf(save.time) : 1;
  const menu = phoneMenu(day, save?.seed ?? 1);
  const items: FoodId[] = [menu.pick, ...menu.more];
  const left = ORDERS_PER_DAY - (progress ? count(progress, `phone_day:${day}`) : 0);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'KeyP' || e.code === 'Escape') {
        logic.set({ overlay: null });
        return;
      }
      const f = items[Number(e.key) - 1];
      if (f) order(f);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  if (!open) return null;
  return (
    <div className="la-phone" data-testid="phone">
      <div className="la-phone-notch" />
      <div className="la-phone-app">Snack Drop</div>
      <div className="la-phone-sub">Free delivery · Sophie's account · {left > 0 ? `${left} order${left > 1 ? 's' : ''} left today` : 'no orders left today'}</div>
      {items.map((f, i) => (
        <button key={f} type="button" className={`la-phone-item${i === 0 ? ' is-pick' : ''}`} data-testid={`order-${f}`} disabled={left <= 0} onClick={() => order(f)}>
          <span className="la-phone-icon" aria-hidden>{FOODS[f].icon}</span>
          <span className="la-phone-name"><span className="hud-key">{i + 1}</span> {FOODS[f].name}{i === 0 && <em> · pick of the day</em>}</span>
          <span className="la-phone-meta">+{FOODS[f].gas} gas · stink ×{FOODS[f].stink}</span>
        </button>
      ))}
      {deliveries.length > 0 && <div className="la-phone-sub">On the way: {deliveries.map((d) => FOODS[d.food as FoodId]?.name ?? d.food).join(', ')}</div>}
      <div className="la-phone-foot">P or Esc to close</div>
    </div>
  );
}
