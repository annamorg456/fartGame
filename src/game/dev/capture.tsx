// Dev only: frames for the smoke check, read from the canvas right after the frame is drawn (inside the same frame, so
// no preserved drawing buffer is needed), and the R3F state for console poking. Mounted by the world driver in dev.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';

type Pending = { resolve: (png: string) => void; scale: number };
const pending: Pending[] = [];

/** The next drawn frame as a PNG data URL (`scale` < 1 shrinks it). */
export function captureFrame(scale = 1): Promise<string> {
  return new Promise((resolve) => pending.push({ resolve, scale }));
}

export function DevCapture() {
  const get = useThree((s) => s.get);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    (window as unknown as { passOutThree?: unknown }).passOutThree = get;
  }, [get]);
  useFrame(({ gl }) => {
    if (!pending.length) return;
    const jobs = pending.splice(0);
    for (const job of jobs) {
      const src = gl.domElement;
      if (job.scale >= 1) {
        job.resolve(src.toDataURL('image/png'));
        continue;
      }
      const c = document.createElement('canvas');
      c.width = Math.round(src.width * job.scale);
      c.height = Math.round(src.height * job.scale);
      c.getContext('2d')?.drawImage(src, 0, 0, c.width, c.height);
      job.resolve(c.toDataURL('image/png'));
    }
  }, 1000);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (pending.length) invalidate();
    }, 100);
    return () => window.clearInterval(id);
  }, [invalidate]);
  return null;
}
