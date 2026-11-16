// Credits completeness (B18 acceptance 6, ASSETS_LICENSES.md §5): every shipped CC-BY asset has an author, is listed
// in public/assets/CREDITS.json (what Help → Credits shows) with that author and license, and its author appears in
// the ASSETS_LICENSES.md ledger. Reads the generated files from disk; fails when the pipeline output drifts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

interface ManifestLicense {
  spdx: string;
  author?: string;
  source?: string;
  url?: string;
}

interface CreditItem {
  title: string;
  author?: string;
  license: string;
  usedFor: string;
}

const root = join(import.meta.dirname, '..', '..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const manifest = JSON.parse(read('public/assets/manifest.json')) as { assets: Array<{ id: string; name: string; license: ManifestLicense }> };
const credits = JSON.parse(read('public/assets/CREDITS.json')) as { sources: Array<{ name: string; items: CreditItem[] }> };
const ledger = read('ASSETS_LICENSES.md');
const items = credits.sources.flatMap((s) => s.items);
const ccBy = manifest.assets.filter((a) => a.license.spdx.startsWith('CC-BY'));

describe('credits completeness (B18)', () => {
  it('only ships CC0, CC-BY or self-made assets', () => {
    const allowed = /^(CC0-1\.0|CC-BY-[34]\.0|self)$/;
    expect(manifest.assets.filter((a) => !allowed.test(a.license.spdx)).map((a) => `${a.id}: ${a.license.spdx}`)).toEqual([]);
  });

  it('every CC-BY asset has an author and a Credits entry with that author and license', () => {
    const missing = ccBy.filter((a) => {
      const author = a.license.author?.trim();
      if (!author) return true;
      return !items.some((i) => i.author === author && i.license === a.license.spdx && (i.title === a.license.source || i.usedFor === a.name));
    });
    expect(missing.map((a) => a.id)).toEqual([]);
    expect(ccBy.length).toBeGreaterThan(0);
  });

  it('no CC-BY Credits entry lacks an author', () => {
    expect(items.filter((i) => i.license.startsWith('CC-BY') && !i.author?.trim()).map((i) => i.title)).toEqual([]);
  });

  it('every CC-BY author is named in the ASSETS_LICENSES.md ledger', () => {
    const authors = [...new Set(ccBy.map((a) => a.license.author ?? ''))];
    expect(authors.filter((name) => !ledger.includes(name))).toEqual([]);
  });
});
