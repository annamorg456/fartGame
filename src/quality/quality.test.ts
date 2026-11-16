import { describe, expect, it } from 'vitest';
import { QUALITY_ORDER, QUALITY_PRESETS, stillQuality } from '../export/quality.ts';
import { type AdaptiveLevel, DEFAULT_EDITOR_SETTINGS, EDITOR_TIERS, editorProfile } from './editor.ts';
import { classifyGpu, type DprCapSetting, type GpuClass, resolveDprCap } from './gpu.ts';
import { VIEWPORT_MODES } from './modes.ts';
import { PROFILE_FIELDS, PROFILE_KEYS, profileDiff } from './profile.ts';
import { isRenderProfile, renderProfile } from './render.ts';
import { beginRenderSession, endRenderSession, isRenderSession, profileFor, qualityStore, resolveProfile } from './store.ts';

const LEVELS: AdaptiveLevel[] = [0, 1, 2, 3, 4, 5, 6, 7];
const SETTINGS = [DEFAULT_EDITOR_SETTINGS, { maxPixelRatio: 1, dprCap: 1 }, { maxPixelRatio: 1.25, dprCap: 'auto' as const }];
const PRESETS = [...QUALITY_ORDER.map((q) => QUALITY_PRESETS[q]), stillQuality('high'), stillQuality('draft')];

describe('quality profile (PERF1)', () => {
  it('every resolved profile has exactly the registered fields', () => {
    const keys = Object.keys(PROFILE_FIELDS).sort();
    for (const mode of VIEWPORT_MODES) {
      expect(Object.keys(editorProfile({ mode, finalQuality: 'high' }, 'idle', 0)).sort()).toEqual(keys);
    }
    expect(Object.keys(renderProfile(QUALITY_PRESETS.standard)).sort()).toEqual(keys);
    expect(PROFILE_KEYS).toHaveLength(keys.length);
  });

  it('editor profiles keep the Solid / Preview / Final rules and the adaptive ladder', () => {
    const preview = (adaptive: AdaptiveLevel) => editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', adaptive);
    expect(preview(0)).toMatchObject({ ao: true, sunShadowMap: null, lampShadow: true, renderScale: 1, pixelRatio: null, characterDetail: null });
    expect(preview(6)).toMatchObject({ renderScale: 0.6, shadowBudget: 1, dof: true, dofMuted: true, subsurface: 0, subdivBudget: 300_000 });
    // PERF9: Final ignores the rungs; idle Final is the exact export look (progressive Final only while busy).
    const final = editorProfile({ mode: 'final', finalQuality: 'high' }, 'idle', 6);
    expect(final).toMatchObject({ renderScale: 2, sunShadowMap: 4096, characterDetail: 'full', motionBlurSamples: 0, helpers: false });
    expect(editorProfile({ mode: 'solid', finalQuality: 'high' }, 'idle', 0)).toMatchObject({ post: false, shadows: false, lights: false });
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', 0, { ...DEFAULT_EDITOR_SETTINGS, maxPixelRatio: 1 }).maxPixelRatio).toBe(1);
  });

  it('render profiles: pixel ratio 1, the preset\'s detail and motion blur, every editor-only field exact', () => {
    const high = renderProfile(QUALITY_PRESETS.high);
    expect(high).toMatchObject({
      mode: 'final', pixelRatio: 1, renderScale: 1, characterDetail: QUALITY_PRESETS.high.characterDetail,
      motionBlurSamples: QUALITY_PRESETS.high.motionBlurSamples, shadowCaching: false, shadowCasters: 'view',
      transmission: 'physical', aoTransparency: true, springs: 'exact', demandFrames: false, subdivMaxLevel: 2,
      cubeShadowCost: 2, lampShadowMap: 1024, cubeUpdateEvery: 1, shadowCulling: false, stableLights: false,
    });
    expect(Object.isFrozen(high)).toBe(true);
    expect(isRenderProfile(high)).toBe(true);
    expect(isRenderProfile(editorProfile({ mode: 'final', finalQuality: 'high' }, 'idle', 0))).toBe(false);
  });

  it('PERF2: Preview caches shadow maps, casts from cages, counts cubes as 6 renders; Final keeps the exact shadows', () => {
    const preview = (adaptive: AdaptiveLevel) => editorProfile({ mode: 'preview', finalQuality: 'standard' }, 'idle', adaptive);
    expect(preview(0)).toMatchObject({
      shadowCaching: true, shadowCasters: 'cage', cubeShadowCost: 6, lampShadowMap: 512, cubeUpdateEvery: 2, shadowCulling: true,
      stableLights: true, shadowBudget: 8,
    });
    expect(preview(3).shadowBudget).toBe(2);
    expect(preview(6).shadowBudget).toBe(1);
    expect(editorProfile({ mode: 'final', finalQuality: 'standard' }, 'idle', 0)).toMatchObject({
      shadowCaching: false, shadowCasters: 'view', cubeShadowCost: 2, lampShadowMap: 1024, cubeUpdateEvery: 1, shadowCulling: false,
      stableLights: false, shadowBudget: QUALITY_PRESETS.standard.shadowBudget,
    });
  });

  it('PERF3: Preview and Solid drop the transmission pre-pass, AO transparency and full particle depth; Final and renders keep them', () => {
    for (const mode of ['preview', 'solid'] as const) {
      expect(editorProfile({ mode, finalQuality: 'standard' }, 'idle', 0)).toMatchObject({
        transmission: 'thin', aoTransparency: false, particleDepth: 'editor', frameScissor: true, dprCap: 1.25,
      });
    }
    const exact = { transmission: 'physical', aoTransparency: true, particleDepth: 'exact', frameScissor: false, dprCap: 2 };
    expect(editorProfile({ mode: 'final', finalQuality: 'standard' }, 'idle', 0, DEFAULT_EDITOR_SETTINGS, 'integrated')).toMatchObject(exact);
    expect(renderProfile(QUALITY_PRESETS.high)).toMatchObject({ ...exact, pixelRatio: 1 });
    const preview = (gpu: GpuClass, dprCap: DprCapSetting = 'auto') =>
      editorProfile({ mode: 'preview', finalQuality: 'standard' }, 'idle', 0, { ...DEFAULT_EDITOR_SETTINGS, dprCap }, gpu).dprCap;
    expect(preview('integrated')).toBe(1);
    expect(preview('discrete')).toBe(1.25);
    expect(preview('integrated', 2)).toBe(2);
    expect(profileFor({ mode: 'preview', finalQuality: 'standard', adaptive: 0, gpu: 'integrated' }).dprCap).toBe(1);
  });

  it('PERF4: Preview and Solid cap the automatic detail at level 1, skip unchanged passes, compact and cull; Final and renders do not', () => {
    for (const mode of ['preview', 'solid'] as const) {
      for (const adaptive of LEVELS) {
        expect(editorProfile({ mode, finalQuality: 'standard' }, 'idle', adaptive)).toMatchObject({
          subdivMaxLevel: 1, subdivSkipUnchanged: true, compactIndex: 'all', characterCulling: true,
        });
      }
    }
    const exact = { subdivMaxLevel: 2, subdivSkipUnchanged: false, compactIndex: 'masked', characterCulling: false };
    expect(editorProfile({ mode: 'final', finalQuality: 'high' }, 'idle', 0)).toMatchObject(exact);
    for (const preset of PRESETS) expect(renderProfile(preset)).toMatchObject(exact);
  });

  it('PERF3: GPU classes from renderer strings', () => {
    expect(classifyGpu('ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('integrated');
    expect(classifyGpu('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('integrated');
    expect(classifyGpu('ANGLE (AMD, AMD Radeon 780M Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('integrated');
    expect(classifyGpu('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('discrete');
    expect(classifyGpu('ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('discrete');
    expect(classifyGpu('ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('discrete');
    expect(classifyGpu('Apple M2')).toBe('integrated');
    expect(classifyGpu('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)')).toBe('integrated');
    expect(classifyGpu('')).toBe('unknown');
    expect(resolveDprCap('auto', 'unknown')).toBe(1.25);
  });

  it('a render session resolves to its render profile for every editor state (no editor setting leaks)', () => {
    for (const preset of PRESETS) {
      const session = renderProfile(preset);
      for (const mode of VIEWPORT_MODES) for (const finalQuality of QUALITY_ORDER) for (const adaptive of LEVELS)
        for (const tier of EDITOR_TIERS) for (const settings of SETTINGS) {
          const resolved = profileFor({ mode, finalQuality, adaptive, tier, settings, session });
          expect(profileDiff(resolved, session)).toEqual([]);
        }
    }
  });

  it('the parity self-test leak really changes the resolved render profile', () => {
    const session = renderProfile(QUALITY_PRESETS.high);
    const leaked = profileFor({ mode: 'solid', finalQuality: 'high', adaptive: 5, session, leak: 'ao' });
    expect(profileDiff(leaked, session)).toEqual(['ao']);
  });

  it('the store memoizes per state and switches to the session for the whole render', () => {
    qualityStore.setState({ mode: 'solid', adaptive: 4 });
    const a = resolveProfile();
    expect(resolveProfile()).toBe(a);
    expect(a.mode).toBe('solid');
    const session = beginRenderSession(QUALITY_PRESETS.standard);
    expect(isRenderSession()).toBe(true);
    expect(resolveProfile()).toBe(session);
    qualityStore.setState({ adaptive: 5, mode: 'preview' });
    expect(resolveProfile()).toBe(session);
    endRenderSession();
    expect(resolveProfile().mode).toBe('preview');
    qualityStore.setState({ mode: 'preview', adaptive: 0 });
  });
});

describe('house lamp shadows (HOUSE3)', () => {
  it("is 'visible' in Preview and Solid, 'all' in Final and every render", () => {
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', 0).houseLampShadows).toBe('visible');
    expect(editorProfile({ mode: 'solid', finalQuality: 'high' }, 'idle', 0).houseLampShadows).toBe('visible');
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'interacting', 6).houseLampShadows).toBe('visible');
    expect(editorProfile({ mode: 'final', finalQuality: 'high' }, 'idle', 0).houseLampShadows).toBe('all');
    for (const preset of PRESETS) expect(renderProfile(preset).houseLampShadows).toBe('all');
    for (const preset of PRESETS) expect(renderProfile(preset).houseShadowCasters).toBe('all');
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', 0).houseShadowCasters).toBe('near');
    expect(editorProfile({ mode: 'final', finalQuality: 'high' }, 'idle', 0).houseShadowCasters).toBe('all');
    expect(PROFILE_FIELDS.houseLampShadows).toBe('visual');
  });
});

describe('soft furniture (QR12)', () => {
  it("is 'editor' in Preview and Solid, 'exact' in Final and every render", () => {
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'playing', 0).softFurniture).toBe('editor');
    expect(editorProfile({ mode: 'solid', finalQuality: 'high' }, 'idle', 0).softFurniture).toBe('editor');
    expect(editorProfile({ mode: 'final', finalQuality: 'high' }, 'idle', 0).softFurniture).toBe('exact');
    for (const preset of PRESETS) expect(renderProfile(preset).softFurniture).toBe('exact');
    expect(PROFILE_FIELDS.softFurniture).toBe('visual');
  });
});

describe('character clock (ANIME1)', () => {
  it("is 'live' in Preview, Solid and progressive Final, 'scene' in Final idle and every render", () => {
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', 0).characterClock).toBe('live');
    expect(editorProfile({ mode: 'solid', finalQuality: 'high' }, 'idle', 0).characterClock).toBe('live');
    expect(editorProfile({ mode: 'final', finalQuality: 'high' }, 'idle', 0).characterClock).toBe('scene');
    expect(editorProfile({ mode: 'final', finalQuality: 'high' }, 'playing', 0).characterClock).toBe('live');
    for (const preset of PRESETS) expect(renderProfile(preset).characterClock).toBe('scene');
    expect(PROFILE_FIELDS.characterClock).toBe('data');
  });
});

describe('render style in the profile (ANIME2)', () => {
  it('renders take the job style; Standard by default; Anime drops the skin subsurface', () => {
    expect(renderProfile(QUALITY_PRESETS.high).style).toBe('standard');
    const anime = renderProfile(QUALITY_PRESETS.high, 'anime');
    expect(anime.style).toBe('anime');
    expect(anime.subsurface).toBe(0);
    expect(anime.animeKeyShadowMap).toBe(4096);
    expect(profileDiff(renderProfile(QUALITY_PRESETS.high), anime).sort()).toEqual(['style', 'subsurface']);
  });

  it('the editor takes the viewport style; Solid is always Standard', () => {
    expect(editorProfile({ mode: 'preview', finalQuality: 'high', style: 'anime' }, 'idle', 0).style).toBe('anime');
    expect(editorProfile({ mode: 'solid', finalQuality: 'high', style: 'anime' }, 'idle', 0).style).toBe('standard');
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', 0).animeKeyShadowMap).toBe(2048);
    expect(editorProfile({ mode: 'final', finalQuality: 'high', style: 'anime' }, 'idle', 0).style).toBe('anime');
  });
});
