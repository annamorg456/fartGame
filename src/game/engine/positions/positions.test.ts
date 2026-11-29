import { describe, expect, it } from 'vitest';
import type { SessionRequest } from '../../core/contracts.ts';
import { DEFAULT_LOOK } from '../../core/save.ts';
import { leanPosition } from './index.ts';
import { foursSet } from './floorFours.ts';

const req = (o: Partial<SessionRequest>): SessionRequest => ({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'], ...o });

describe('the lean positions registry', () => {
  it('leaves the floor face-sit to its own path', () => {
    expect(leanPosition(req({}))).toBeNull();
    expect(leanPosition(req({ room: 'kitchen' }))).toBeNull();
  });

  it('plays the fart box in the box set for his body', () => {
    const p = leanPosition(req({ position: 'fart_box', room: 'bedroom' }))!;
    expect(p.id).toBe('fart_box');
    expect(p.position).toBe('fart_box');
    expect(p.set({ ...DEFAULT_LOOK, body: 'built' }, req({ position: 'fart_box' }))).toBe('session-box-built');
    expect(p.startLine?.key).toBe('box_start');
  });

  it('plays all fours in the closet for hide and seek, on the floor in the floor face-sit\'s rooms', () => {
    const closet = leanPosition(req({ situation: 'hide_seek', position: 'all_fours', room: 'bedroom' }))!;
    expect(closet.id).toBe('closet');
    expect(closet.set(DEFAULT_LOOK, req({ position: 'all_fours' }))).toBe(`session-closet-${DEFAULT_LOOK.body}`);
    expect(leanPosition(req({ situation: 'hide_seek', position: 'all_fours' }))!.id).toBe('closet');
    const rug = leanPosition(req({ position: 'all_fours', room: 'living' }))!;
    expect(rug.id).toBe('floor_fours');
    expect(rug.set({ ...DEFAULT_LOOK, body: 'fit' }, req({ position: 'all_fours', room: 'living' }))).toBe('session-fours-fit');
    expect(leanPosition(req({ position: 'all_fours', room: 'kitchen' }))!.set({ ...DEFAULT_LOOK, body: 'fit' }, req({ position: 'all_fours', room: 'kitchen' }))).toBe('session-fours-kitchen-fit');
    expect(foursSet({ ...DEFAULT_LOOK, body: 'skinny' }, 'rug')).toBe('session-fours-skinny');
  });
});
