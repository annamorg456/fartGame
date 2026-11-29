// The credits page the release ships (credits.html, linked from the title): every source of the pipeline's ledger
// (public/assets/CREDITS.json, written by `npm run pipeline -- credits`) with its authors, licences and links. Pure.

export interface Credits {
  sources: Array<{
    name: string;
    url: string;
    license: string;
    note?: string;
    items: Array<{ title: string; author: string; license: string; url?: string; usedFor?: string }>;
  }>;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const link = (text: string, url?: string): string => (url && /^https?:\/\//.test(url) ? `<a href="${esc(url)}" rel="noopener">${esc(text)}</a>` : esc(text));

export function creditsPage(c: Credits): string {
  const rows = c.sources.map((s) => `<section><h2>${link(s.name, s.url)} <small>${esc(s.license)}</small></h2>${s.note ? `<p>${esc(s.note)}</p>` : ''}<ul>${
    s.items.map((i) => `<li>${link(i.title, i.url)} by ${esc(i.author)} (${esc(i.license)})${i.usedFor ? `: ${esc(i.usedFor)}` : ''}</li>`).join('')
  }</ul></section>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Pass Out: credits</title>
<style>body{margin:0 auto;max-width:860px;padding:24px;background:#15171c;color:#e8e6e3;font:15px/1.5 system-ui,sans-serif}a{color:#f0b35c}h2{font-size:17px;margin:24px 0 4px}small{color:#9a9690;font-weight:400}li{margin:2px 0}</style>
</head><body><h1>Pass Out: credits</h1>
<p>The game is made with these sources, modified for it. CC BY works are used under their licence: the authors below made them.</p>
${rows}
</body></html>
`;
}
