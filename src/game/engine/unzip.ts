// The release build stores its baked files gzipped where that shrinks them (E3C, asset-pipeline/node/gameBuild): a static
// host does not compress a GLB by itself. Told by the content, not the name: a file that is not gzip (the dev server's, or
// one the host already unpacked through Content-Encoding) comes back as it is. No React.

/** The bytes unpacked (gzip by its magic number), or as they came. */
export async function unzip(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b || head[2] !== 8) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
