// Blanket actions (SPEC §28.2, BL1): add a blanket to a bed (it replaces the bed's own duvet) or a throw to a couch
// (BL2, §28.5), find a bed's blanket,
// edit blankets (one step; slider and grip drags coalesce), and the bed support of a blanket for the viewport.
import { bedSupport, type BedSupport, blanketSupport, holdsBlanket, isBedAsset, isCouchAsset } from '../blanket/model.ts';
import { type BlanketPatch, editBlanket } from '../document/commands/blanket.ts';
import { addEntity } from '../document/commands/entities.ts';
import { createBlanket, createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { BlanketEntity, Entity, Id, SceneDoc } from '../document/types.ts';
import type { ContextMenuContext, ContextMenuItem } from '../viewport/contextMenu/registry.ts';
import { useAssets } from './assets.ts';
import { editor } from './editorStore.ts';

const doc = (): SceneDoc => docs.store.getState().doc;

/** The blanket lying on a bed, if any. */
export function blanketOf(bedId: Id, entities: Readonly<Record<Id, Entity>> = doc().entities): BlanketEntity | undefined {
  for (const e of Object.values(entities)) if (e.kind === 'blanket' && e.parentId === bedId) return e;
  return undefined;
}

/** True when the prop is a bed (asset tag "bed"). */
export function isBed(entity: Entity | undefined): boolean {
  if (entity?.kind !== 'prop') return false;
  const asset = useAssets.getState().registry?.get(entity.assetId);
  return asset ? isBedAsset(asset.tags) : false;
}

/** BL2: true when the prop is a couch (asset tag "couch" or "sofa"; it takes a throw blanket). */
export function isCouch(entity: Entity | undefined): boolean {
  if (entity?.kind !== 'prop') return false;
  const asset = useAssets.getState().registry?.get(entity.assetId);
  return asset ? isCouchAsset(asset.tags) : false;
}

/** True when a blanket can lie on the prop (beds and couches). */
export function holdsBlanketProp(entity: Entity | undefined): boolean {
  if (entity?.kind !== 'prop') return false;
  const asset = useAssets.getState().registry?.get(entity.assetId);
  return asset ? holdsBlanket(asset.tags) : false;
}

/** Throw blankets start folded over the knees, in a warm wool color. */
const THROW = { cover: 0.1, fold: 0.6, color: '#a85f45' };

/** Adds a blanket to a bed, or a throw to a couch (or selects the one it has), and selects it. */
export function addBlanket(bedId: Id): Id | null {
  const bed = doc().entities[bedId];
  if (!holdsBlanketProp(bed)) return null;
  const existing = blanketOf(bedId);
  if (existing) {
    editor.select([existing.id]);
    return existing.id;
  }
  const id = createId();
  const seed = Math.floor(Math.random() * 1000);
  const blanket = isCouch(bed)
    ? (() => {
      const b = createBlanket(id, bedId, `${bed?.name ?? 'Couch'} throw`, seed);
      return { ...b, cover: THROW.cover, fold: THROW.fold, look: { ...b.look, color: THROW.color } };
    })()
    : createBlanket(id, bedId, `${bed?.name ?? 'Bed'} blanket`, seed);
  docs.dispatch(addEntity, { entity: blanket });
  editor.select([id]);
  return id;
}

/** Edits blankets (one step; `coalesce` merges a drag). */
export function editBlankets(ids: readonly Id[], patch: BlanketPatch, label: string, coalesce?: string): void {
  docs.dispatch(editBlanket, { ids: [...ids], patch, label, coalesce });
}

/** The box a blanket lies on (from its bed's asset; a couch seat for throws, BL2). */
export function supportOfBed(bedId: Id | null, entities: Readonly<Record<Id, Entity>> = doc().entities): BedSupport | null {
  const bed = bedId ? entities[bedId] : undefined;
  if (bed?.kind !== 'prop') return null;
  const asset = useAssets.getState().registry?.get(bed.assetId);
  return (asset ? blanketSupport(asset) : null) ?? bedSupport(bed.assetId, asset?.dimensions);
}

/** Right-click entries: beds get "Add blanket" (or select theirs); blankets get pull up / fold down / lift and their bed. */
export function blanketMenuItems(ctx: ContextMenuContext): ContextMenuItem[] {
  const all = doc().entities;
  const target = ctx.targetId ? all[ctx.targetId] : undefined;
  if (!target) return [];
  if (target.kind === 'prop' && holdsBlanketProp(target)) {
    const blanket = blanketOf(target.id, all);
    const what = isBed(target) ? 'blanket' : 'throw blanket';
    return [blanket
      ? { id: 'select-blanket', section: 'blanket', label: `Select ${what}`, run: () => editor.select([blanket.id]) }
      : { id: 'add-blanket', section: 'blanket', label: `Add ${what}`, run: () => { addBlanket(target.id); } }];
  }
  if (target.kind !== 'blanket') return [];
  const ids = [target.id];
  if (target.parentId && isCouch(all[target.parentId])) {
    const couchId = target.parentId;
    return [
      { id: 'throw-over', section: 'blanket', label: 'Pull over the legs', run: () => editBlankets(ids, { cover: 1 }, 'Pull throw over the legs') },
      { id: 'throw-fold', section: 'blanket', label: 'Fold up on the knees', run: () => editBlankets(ids, { cover: 0 }, 'Fold throw up') },
      { id: 'select-bed', section: 'blanket', label: 'Select couch', run: () => editor.select([couchId]) },
    ];
  }
  const items: ContextMenuItem[] = [
    { id: 'blanket-up', section: 'blanket', label: 'Pull blanket up', run: () => editBlankets(ids, { cover: 1 }, 'Pull blanket up') },
    // BL3 (§38.1): over the pillows, heads hidden.
    { id: 'blanket-heads', section: 'blanket', label: 'Pull over the heads', run: () => editBlankets(ids, { cover: 1.25 }, 'Pull blanket over the heads') },
    { id: 'blanket-half', section: 'blanket', label: 'Turn blanket down', run: () => editBlankets(ids, { cover: 0.55 }, 'Turn blanket down') },
    { id: 'blanket-down', section: 'blanket', label: 'Fold blanket to the foot', run: () => editBlankets(ids, { cover: 0 }, 'Fold blanket to the foot') },
    {
      id: 'blanket-lift', section: 'blanket', label: target.sideLiftL > 0 || target.sideLiftR > 0 ? 'Lower the sides' : 'Lift left side',
      run: () => editBlankets(ids, target.sideLiftL > 0 || target.sideLiftR > 0 ? { sideLiftL: 0, sideLiftR: 0 } : { sideLiftL: 1 }, 'Blanket side lift'),
    },
  ];
  if (target.parentId) {
    const bedId = target.parentId;
    items.push({ id: 'select-bed', section: 'blanket', label: 'Select bed', run: () => editor.select([bedId]) });
  }
  return items;
}
