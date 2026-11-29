// The adults-only gate (the user, 2026-11-29: "give a clear warning that the site that will be on is 18+ only, and that
// it's a kink game"). A full-screen notice over the page before anything of the game is shown: what the game is, that it
// is for adults only, and a confirmation. Plain DOM, no React, loaded by game.html before the game's own entry, so it
// covers both runtimes and the title screen. The confirmation is remembered in this browser (a convenience only: when
// storage is blocked, the gate simply asks again).

const KEY = 'passOut.adultConfirmed.v1';

function remembered(): boolean {
  try {
    return window.localStorage.getItem(KEY) === 'yes';
  } catch {
    return false;
  }
}

function remember(): void {
  try {
    window.localStorage.setItem(KEY, 'yes');
  } catch {
    // Storage blocked: the gate asks again next time.
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.setAttribute('style', style);
  if (text !== undefined) node.textContent = text;
  return node;
}

function showGate(): void {
  const overlay = el(
    'div',
    'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:16px;' +
      'background:#0b0b0d;color:#eee;font-family:"Inter Variable",system-ui,sans-serif;overflow:auto;',
  );
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'age-gate-title');

  const card = el(
    'div',
    'max-width:560px;width:100%;background:#16161a;border:1px solid #3a3a42;border-radius:14px;padding:28px 24px;' +
      'box-shadow:0 20px 60px rgba(0,0,0,.6);line-height:1.5;',
  );
  const badge = el(
    'div',
    'display:inline-block;font-weight:800;font-size:14px;letter-spacing:.06em;color:#0b0b0d;background:#f2c94c;' +
      'border-radius:6px;padding:4px 10px;margin-bottom:14px;',
    '18+ ADULTS ONLY',
  );
  const title = el('h1', 'margin:0 0 12px;font-size:26px;line-height:1.2;color:#fff;', 'This is a kink game for adults');
  title.id = 'age-gate-title';
  const p1 = el(
    'p',
    'margin:0 0 10px;color:#d6d6dc;',
    'Pass Out is an adult fetish game built around fart humor: characters fart on each other, sniffing, ' +
      'face-sitting, fart contests and fainting from the smell. It contains no explicit sexual content, but it is ' +
      'kink content made for adults who know what it is and want to see it.',
  );
  const p2 = el(
    'p',
    'margin:0 0 10px;color:#d6d6dc;',
    'Every character in the game is an adult (20 to 26 years old). Everything is fictional and meant to be silly.',
  );
  const p3 = el(
    'p',
    'margin:0 0 20px;color:#fff;font-weight:600;',
    'This site is for adults only. Enter only if you are at least 18 years old (or the age of majority where you ' +
      'live) and you are fine with this kind of content.',
  );
  const row = el('div', 'display:flex;gap:12px;flex-wrap:wrap;');
  const enter = el(
    'button',
    'flex:1 1 220px;cursor:pointer;font:inherit;font-weight:700;font-size:16px;padding:12px 16px;border-radius:10px;' +
      'border:0;background:#f2c94c;color:#0b0b0d;',
    'I am 18 or older, enter',
  );
  const leave = el(
    'button',
    'flex:1 1 140px;cursor:pointer;font:inherit;font-size:16px;padding:12px 16px;border-radius:10px;' +
      'border:1px solid #55555f;background:transparent;color:#eee;',
    'Leave',
  );
  enter.type = 'button';
  leave.type = 'button';

  enter.addEventListener('click', () => {
    remember();
    overlay.remove();
  });
  leave.addEventListener('click', () => {
    card.replaceChildren(
      el('h1', 'margin:0 0 10px;font-size:22px;color:#fff;', 'Goodbye'),
      el('p', 'margin:0;color:#d6d6dc;', 'This game is for adults only. You can close this tab.'),
    );
    if (window.history.length > 1) window.history.back();
  });

  row.append(enter, leave);
  card.append(badge, title, p1, p2, p3, row);
  overlay.append(card);
  document.body.append(overlay);
  enter.focus();
}

if (!remembered()) {
  if (document.body) showGate();
  else document.addEventListener('DOMContentLoaded', showGate, { once: true });
}
