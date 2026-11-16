// The GPU class (PERF3, SPEC §45.3): the editor's DPR cap is 1.0 on integrated GPUs and 1.25 otherwise. The class
// comes from the WebGL renderer string (WEBGL_debug_renderer_info, ANGLE on Windows). Software renderers count as
// integrated (the cheapest setting). Pure, React-free.

export type GpuClass = 'integrated' | 'discrete' | 'unknown';

const SOFTWARE = /swiftshader|llvmpipe|softpipe|microsoft basic render|software/i;
const DISCRETE = /nvidia|geforce|quadro|\brtx\b|\bgtx\b|radeon\s*(\(tm\)\s*)?(rx|pro|r9|r7|hd)\b|arc\s*(\(tm\)\s*)?a\d{3}|firepro/i;
const INTEGRATED = new RegExp([
  'intel', 'iris', 'uhd graphics', 'hd graphics', 'radeon\\s*(\\(tm\\)\\s*)?graphics', 'radeon\\s*(\\(tm\\)\\s*)?\\d{3}m\\b',
  'vega\\s*\\d+\\s*graphics', 'apple\\s*(m\\d|gpu)', 'mali', 'adreno', 'powervr', 'qualcomm',
].join('|'), 'i');

/** Pure: the class of a WebGL renderer string ('' or an unknown name → 'unknown'). */
export function classifyGpu(renderer: string): GpuClass {
  if (SOFTWARE.test(renderer)) return 'integrated';
  if (DISCRETE.test(renderer)) return 'discrete';
  if (INTEGRATED.test(renderer)) return 'integrated';
  return 'unknown';
}

/** The editor DPR cap setting: automatic by GPU class, or a fixed ratio. */
export type DprCapSetting = 'auto' | number;

/** PERF3: the automatic caps. */
export const DPR_CAP_INTEGRATED = 1;
export const DPR_CAP_OTHER = 1.25;

/** Pure: the editor's device pixel ratio cap for a setting and a GPU class. */
export function resolveDprCap(setting: DprCapSetting, gpu: GpuClass): number {
  if (setting !== 'auto') return Math.max(0.5, setting);
  return gpu === 'integrated' ? DPR_CAP_INTEGRATED : DPR_CAP_OTHER;
}
