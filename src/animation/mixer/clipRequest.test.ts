import { describe, expect, it } from 'vitest';
import { requestBaseClip } from './clipRequest.ts';

describe('requestBaseClip', () => {
  it('loads a new clip and waits for one already loading', () => {
    expect(requestBaseClip('clip.kneel', 'clip.lie_back', '')).toEqual({ load: true, requested: 'clip.kneel' });
    expect(requestBaseClip('clip.kneel', 'clip.lie_back', 'clip.kneel')).toEqual({ load: false, requested: 'clip.kneel' });
  });

  it('asking for the playing clip again drops a pending load (A, B, back to A before B lands)', () => {
    let requested = '';
    const active = 'clip.lie_back';
    requested = requestBaseClip('clip.kneel', active, requested).requested;
    const back = requestBaseClip('clip.lie_back', active, requested);
    expect(back.load).toBe(false);
    requested = back.requested;
    // B's load lands: it plays only while it is still the requested clip.
    expect(requested === 'clip.kneel').toBe(false);
    expect(requested).toBe('');
  });

  it('a request for the playing clip with nothing loading changes nothing', () => {
    expect(requestBaseClip('clip.lie_back', 'clip.lie_back', '')).toEqual({ load: false, requested: '' });
  });
});
