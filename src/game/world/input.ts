// Keyboard and mouse for the game (docs/GAME_PLAN.md §4.1, PC first): held keys (WASD, Shift), edge presses (E, F, V,
// Space, Escape, ...) taken once, and mouse look with pointer lock (the delta since the last frame). Installed once
// per page; the canvas element asks for pointer lock on click.

const held = new Set<string>();
const pressed: string[] = [];
let mouseDx = 0;
let mouseDy = 0;
let installed = false;
/** False while a menu or dialog owns the keys (the world ignores movement then). */
let worldKeys = true;

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

export function installInput(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', (e) => {
    if (isTyping(e.target)) return;
    if (!e.repeat) pressed.push(e.code);
    held.add(e.code);
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => held.delete(e.code));
  window.addEventListener('blur', () => held.clear());
  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement) {
      mouseDx += e.movementX;
      mouseDy += e.movementY;
    }
  });
}

export const input = {
  isHeld: (code: string): boolean => worldKeys && held.has(code),
  /** True once per press of `code` (later calls in the same frame see false). */
  take(code: string): boolean {
    const i = pressed.indexOf(code);
    if (i < 0) return false;
    pressed.splice(i, 1);
    return true;
  },
  /** Mouse movement since the last call (pixels), zero without pointer lock. */
  mouse(): { dx: number; dy: number } {
    const out = { dx: mouseDx, dy: mouseDy };
    mouseDx = 0;
    mouseDy = 0;
    return out;
  },
  /** Drops the presses not taken this frame (call at the end of the world frame). */
  endFrame(): void {
    pressed.length = 0;
  },
  setWorldKeys(on: boolean): void {
    worldKeys = on;
    if (!on) held.clear();
  },
  /** Scripted play (the smoke check): a key press as if typed. */
  press(code: string): void {
    pressed.push(code);
  },
  hold(code: string, on: boolean): void {
    if (on) held.add(code);
    else held.delete(code);
  },
  /** Scripted mouse look (the smoke check). */
  look(dx: number, dy: number): void {
    mouseDx += dx;
    mouseDy += dy;
  },
};

export function requestPointerLock(el: HTMLElement): void {
  if (document.pointerLockElement === el) return;
  try {
    const result = el.requestPointerLock() as unknown;
    if (result instanceof Promise) result.catch(() => undefined);
  } catch {
    // Not allowed here (no user gesture, an iframe): mouse look waits for the next click.
  }
}
