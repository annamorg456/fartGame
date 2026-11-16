// QR1 (SPEC §43.1), follow-up #44: sitting on a hollow prop's lid is not sitting inside it (no walls, the back fit as
// usual); resting under the rim (auto frame or anchor) is, also in a shallow pan.
import { afterAll, describe, expect, it } from 'vitest';
import { useAssets } from '../../app/assets.ts';
import type { AssetRegistry } from '../../assets/registry.ts';
import type { SceneDoc } from '../../document/types.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import { isHollowTarget } from './fitSupport.ts';

const ASSETS: Record<string, unknown> = {
  'prop.box_head': {
    id: 'prop.box_head', hollow: { rimHeight: 0.42, innerFloorHeight: 0.02 },
    anchors: [{ id: 'sit_hole', position: [-0.08, 0.42, 0] }, { id: 'lie_head_in', position: [-0.7, 0, 0] }],
  },
  'prop.pan': { id: 'prop.pan', hollow: { rimHeight: 0.048, innerFloorHeight: 0.004 } },
  'prop.crate': { id: 'prop.crate' },
};

const doc = (assetId: string): SceneDoc => ({ entities: { box: { kind: 'prop', assetId } } }) as unknown as SceneDoc;
const on = (anchor: string, autoY?: number): Attachment => ({
  target: { type: 'object', id: 'box' }, anchor, pose: 'sit', offset: [0, 0, 0], rotationDeg: { yaw: 0, pitch: 0, roll: 0 },
  ...(autoY === undefined ? {} : { autoFrame: { position: [0, autoY, 0], normal: [0, 1, 0], forward: [0, 0, 1] } }),
}) as unknown as Attachment;

describe('isHollowTarget', () => {
  const before = useAssets.getState().registry;
  useAssets.setState({ registry: { get: (id: string) => ASSETS[id] } as unknown as AssetRegistry });
  afterAll(() => useAssets.setState({ registry: before }));

  it('tells a lid sitter from a body inside', () => {
    expect(isHollowTarget(doc('prop.box_head'), on('sit_hole'))).toBe(false);
    expect(isHollowTarget(doc('prop.box_head'), on('auto', 0.02))).toBe(true);
    expect(isHollowTarget(doc('prop.box_head'), on('auto', 0.42))).toBe(false);
  });

  it('counts the inside of a shallow pan, and nothing for a solid prop or the floor', () => {
    expect(isHollowTarget(doc('prop.pan'), on('auto', 0.004))).toBe(true);
    expect(isHollowTarget(doc('prop.crate'), on('auto', 0))).toBe(false);
    expect(isHollowTarget(doc('prop.box_head'), { ...on('auto', 0), target: { type: 'floor' } } as unknown as Attachment)).toBe(false);
  });
});
