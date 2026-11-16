import { describe, expect, it } from 'vitest';
import type { SceneDoc } from '../document/types.ts';
import { createAttachment } from '../interaction/attachment/model.ts';
import { stackPiece } from './piece.ts';

const scene = (entities: Record<string, unknown>): SceneDoc => ({ entities } as unknown as SceneDoc);
const onBed = createAttachment({ type: 'object', id: 'bed' }, 'lay-back', undefined, 'lie_left');
const onMan = createAttachment({ type: 'character', id: 'man' }, 'sit');

describe('stackPiece (follow-up #46)', () => {
  it('finds the bed under a rider on a man lying on it', () => {
    expect(stackPiece(scene({ man: { kind: 'character', attachment: onBed } }), onMan)).toBe(onBed);
  });

  it('walks down several riders', () => {
    const onWoman = createAttachment({ type: 'character', id: 'woman' }, 'sit');
    const doc = scene({ man: { kind: 'character', attachment: onBed }, woman: { kind: 'character', attachment: onMan } });
    expect(stackPiece(doc, onWoman)).toBe(onBed);
  });

  it('is null on the floor, with a free base and in a loop', () => {
    const onFloor = createAttachment({ type: 'floor' }, 'lay-back');
    expect(stackPiece(scene({ man: { kind: 'character', attachment: onFloor } }), onMan)).toBeNull();
    expect(stackPiece(scene({ man: { kind: 'character', attachment: null } }), onMan)).toBeNull();
    expect(stackPiece(scene({ man: { kind: 'character', attachment: createAttachment({ type: 'character', id: 'man' }, 'sit') } }), onMan)).toBeNull();
  });
});
