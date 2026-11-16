// Work a render waits for before it takes the viewport (BLQ1, SPEC §44.1): the blanket cloth bake registers here so
// stills and videos never render the parametric stand-in. The waits run before the render claims the host, since
// they may need the live viewport themselves. No React.

export type RenderWait = (onProgress: (stage: string, fraction: number) => void) => Promise<void>;

const waits = new Set<RenderWait>();

export function registerRenderWait(wait: RenderWait): () => void {
  waits.add(wait);
  return () => {
    waits.delete(wait);
  };
}

/** Resolves once every registered wait is done. */
export async function beforeRender(onProgress: (stage: string, fraction: number) => void = () => undefined): Promise<void> {
  for (const wait of [...waits]) await wait(onProgress);
}
