// The post stack (SPEC §3.3, §9.5, §34.1, §34.4; owned by viewport/postfx), in the §34.4 order: render → SKIN1 skin
// subsurface blur (half resolution in Preview, full in Final; SPEC §39.1) → N8AO →
// (C1 camera DOF) → (C3 crossfade, whip blur: scene-camera view only) → LGT2 white balance (own pass, Final) → LGT2
// bloom (HDR, half resolution in Preview) → tone mapping (exposure) → LGT2 grading (Final) → (C1 vignette and grain,
// Final) → SMAA. Solid mode mounts no post stack at all (§34.5).
// Tone mapping happens exactly once, here: the composer switches the renderer's own tone mapping off while it is
// mounted, and the ToneMapping effect applies AgX (or the preset's operator) with the renderer's exposure: 2^EV of the
// preset times 2^EV of the camera that drives the look (LGT2: the look-through camera, cut-aware; in Final also the
// scene camera from the editor view), set every frame so keyed exposure plays.
// PERF3 (SPEC §45.3): N8AO's transparency-aware mode (2 more scene renders a frame) follows the profile
// (aoTransparency.ts: off in the editor); look-through scissors the scene render to the camera frame (frameScissor.ts).
// PERF5 (SPEC §45.5): the interaction tier turns N8AO off (profile.ao) and mutes bloom, DOF and the skin blur
// (profile.effectsMuted), every frame from the profile.
// ANIME2 (SPEC §46.3): a style with Neutral tone mapping (Anime) uses Neutral at exposure 1 (times the camera's EV);
// the camera look's white balance and grading apply only with the anime setting "Use camera look". Standard as before.
// ANIME3: Anime grades with its own saturation and contrast (times the camera look's when "Use camera look" is on).
// ANIME5 (SPEC §46.5): a style with edges (Anime) mounts the anime edge pass after the camera look and before SMAA
// (animeEdges.ts); Standard's stack is unchanged.
import { useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping } from '@react-three/postprocessing';
import type { N8AOPostPass } from 'n8ao';
import { type BloomEffect, EffectPass, RenderPass, ToneMappingMode } from 'postprocessing';
import type { Camera, Scene } from 'three';
import { useLayoutEffect, useRef } from 'react';
import { DEFAULT_CAMERA_LOOK, NEUTRAL_WHITE_BALANCE_K } from '../../cameras/model.ts';
import type { LightingPreset } from '../../rooms/lighting/preset.ts';
import { useViewportLighting } from '../lighting/lightingStore.ts';
import { currentQualitySettings, useQualitySettings } from '../lighting/quality.ts';
import { offlineFrame } from '../offline/renderState.ts';
import { bloomParams } from './bloom.ts';
import { CameraDof, CameraLook } from './CameraEffects.tsx';
import { drivingCamera } from './cameraLook.ts';
import { animeGrading, GradingEffect, gradingUniforms } from './grading.ts';
import { CrossfadeFx, WhipBlurFx } from './TransitionFx.tsx';
import { SKIN_LEGACY } from '../../character/materials/skin.ts';
import { SubsurfacePass } from './subsurface.ts';
import { WhiteBalanceEffect } from './whiteBalance.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { type AoTransparencyPass, applyAoTransparency, trackAoTransparencyRenders } from './aoTransparency.ts';
import { scissorRenderPass } from './frameScissor.ts';
import { setEffectMuted } from './effectMute.ts';
import { onMeasureSteps } from '../frames/measureSteps.ts';
import { docs } from '../../document/store.ts';
import { styleDefinition } from '../../style/registry.ts';
import { animeSettingsFor } from '../style/swap.ts';
import { AnimeEdgeEffect } from './animeEdges.ts';
import { resolveEdgeScope } from '../../style/edges.ts';
import { transitionFx } from './transitions.ts';

const MODES: Readonly<Record<LightingPreset['toneMapping'], ToneMappingMode>> = {
  agx: ToneMappingMode.AGX,
  neutral: ToneMappingMode.NEUTRAL,
  aces: ToneMappingMode.ACES_FILMIC,
};

/** AO without a room (studio light): softer contact shadows on the shadow floor. */
const STUDIO_AO = { intensity: 2, radius: 0.4 };
const NEUTRAL_GRADING = gradingUniforms(DEFAULT_CAMERA_LOOK);

// One viewport: the white balance pass, the grading effect, the skin subsurface pass and the anime edge pass are
// shared module objects (created on first use).
let look: {
  wb: WhiteBalanceEffect; wbPass: EffectPass; grading: GradingEffect; subsurface: SubsurfacePass; edges: AnimeEdgeEffect;
} | null = null;
const lookParts = () => {
  if (!look) {
    const wb = new WhiteBalanceEffect();
    look = {
      wb, wbPass: new EffectPass(undefined, wb), grading: new GradingEffect(), subsurface: new SubsurfacePass(), edges: new AnimeEdgeEffect(),
    };
  }
  return look;
};

/** PERF3: the composer's scene render, scissored to the camera frame while looking through (frameScissor.ts). */
const scissoredRenderPass = (scene: Scene, camera: Camera): RenderPass => {
  const pass = new RenderPass(scene, camera);
  scissorRenderPass(pass);
  return pass;
};

export function PostFx() {
  const { post } = useQualitySettings();
  return post ? <PostStack /> : null;
}

function PostStack() {
  const sceneToneMapping = useViewportLighting((s) => s.resolved?.toneMapping ?? 'agx');
  const ao = useViewportLighting((s) => s.resolved?.ao) ?? STUDIO_AO;
  const quality = useQualitySettings();
  const toneMapping = styleDefinition(quality.style).post.toneMapping === 'neutral' ? 'neutral' : sceneToneMapping;
  const edgePass = styleDefinition(quality.style).post.edges;
  const n8ao = useRef<N8AOPostPass>(null);
  const bloom = useRef<BloomEffect>(null);
  const get = useThree((s) => s.get);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const { wbPass, grading, subsurface, edges } = lookParts();
  const initialBloom = bloomParams();

  useLayoutEffect(() => {
    // Tone mapping and the output conversion come after AO: N8AO must not gamma-correct.
    if (n8ao.current) n8ao.current.configuration.gammaCorrection = false;
  });

  // SKIN1: the skin writes its mask only into this composer's scene render (see subsurface.ts).
  useLayoutEffect(() => {
    const pass = lookParts().subsurface;
    pass.setView(scene, camera);
    pass.enabled = quality.subsurface > 0;
    if (quality.subsurface > 0) pass.setScale(quality.subsurface);
  }, [scene, camera, quality.subsurface]);

  // After the camera rig (0.5) and the camera effects (0.7), before the composer renders (1).
  // PERF6: the cloth sampler's measure steps draw nothing; the composer's render (its clears and passes) is stubbed
  // out around them.
  useLayoutEffect(() => {
    let stubbed: { composer: NonNullable<typeof offlineFrame.composer>; render: (delta?: number) => void } | null = null;
    return onMeasureSteps({
      begin: () => {
        const composer = offlineFrame.composer;
        if (!composer) return;
        stubbed = { composer, render: composer.render };
        composer.render = () => undefined;
      },
      end: () => {
        if (stubbed) stubbed.composer.render = stubbed.render;
        stubbed = null;
      },
    });
  }, []);

  useTimedFrame('post setup', () => {
    const settings = currentQualitySettings();
    const cam = drivingCamera(settings.mode === 'final');
    const styled = styleDefinition(settings.style).post.toneMapping === 'neutral';
    const base = styled ? 1 : useViewportLighting.getState().resolved?.exposure ?? 1;
    get().gl.toneMappingExposure = base * 2 ** (cam?.exposureEV ?? 0);
    const values = { ...DEFAULT_CAMERA_LOOK, ...cam?.look };
    const animeColor = styled ? animeSettingsFor(docs.store.getState().doc.render.anime).color : null;
    const cameraLook = !animeColor || animeColor.useCameraLook;
    const graded = settings.lookFx && cam !== null && cameraLook;
    const parts = lookParts();
    parts.wb.setKelvin(graded ? cam.whiteBalanceK : NEUTRAL_WHITE_BALANCE_K);
    parts.wbPass.enabled = graded && Math.abs(cam.whiteBalanceK - NEUTRAL_WHITE_BALANCE_K) > 1;
    if (animeColor) parts.grading.set(animeGrading(animeColor, graded ? gradingUniforms(values) : null));
    else parts.grading.set(graded ? gradingUniforms(values) : NEUTRAL_GRADING);
    if (bloom.current) bloom.current.intensity = bloomParams(values.bloom).intensity;
    // PERF5: the interaction tier mutes bloom and the skin blur (mounted, no recompile; effectMute.ts).
    setEffectMuted(bloom.current, settings.effectsMuted);
    parts.subsurface.enabled = !settings.effectsMuted && settings.subsurface > 0 && SKIN_LEGACY.value < 0.5;
    // ANIME5: the edge pass's inputs (the effect is mounted only while the style has edges).
    if (styleDefinition(settings.style).post.edges) {
      const outline = animeSettingsFor(docs.store.getState().doc.render.anime).outline;
      parts.edges.setFrame({
        camera: get().camera, scope: resolveEdgeScope(outline), thicknessPx: outline.edges.thicknessPx, depth: outline.edges.depth,
        normal: outline.edges.normal, ink: outline.color, colored: outline.colored, scale: settings.animeEdgeScale,
        normals: settings.animeEdgeNormals, strength: 1 - Math.min(1, Math.max(0, transitionFx.mix)),
      });
    }
    if (n8ao.current) {
      trackAoTransparencyRenders(n8ao.current);
      applyAoTransparency(n8ao.current as unknown as AoTransparencyPass, settings.aoTransparency);
    }
  }, 0.75);

  return (
    // Stencil: the window backdrop is drawn only through the glass (RoomRuntime).
    // B15: the offline renderer sets the effects' clock per sample through this ref.
    <EffectComposer ref={(composer) => { offlineFrame.composer = composer; }} multisampling={0} stencilBuffer
      renderPass={scissoredRenderPass}>
      <primitive object={subsurface} dispose={null} />
      <N8AO ref={n8ao} enabled={quality.ao} aoRadius={ao.radius} intensity={ao.intensity} distanceFalloff={1}
        quality={quality.aoQuality} halfRes={quality.aoHalfRes} />
      <CameraDof />
      <CrossfadeFx />
      <WhipBlurFx />
      <primitive object={wbPass} dispose={null} />
      <Bloom ref={bloom} mipmapBlur intensity={initialBloom.intensity} luminanceThreshold={initialBloom.luminanceThreshold}
        luminanceSmoothing={initialBloom.luminanceSmoothing} radius={initialBloom.radius} resolutionScale={quality.bloomScale} />
      <ToneMapping mode={MODES[toneMapping]} />
      <primitive object={grading} dispose={null} />
      <CameraLook />
      {edgePass ? <primitive object={edges} dispose={null} /> : null}
      {/* The game fork's low quality drops SMAA (profile.smaa; every studio profile with a post stack keeps it). */}
      {quality.smaa ? <SMAA /> : null}
    </EffectComposer>
  );
}
