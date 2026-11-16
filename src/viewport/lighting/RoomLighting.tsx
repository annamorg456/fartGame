// Viewport lighting (SPEC §9.4, §9.5, §34.1, §34.2). With a room: the room's preset resolved against the document's
// overrides — HDRI environment (0.2–0.5 indoors, no ambient or hemisphere light) and exposure. LGT1: the preset's sun,
// window fill and key, and every lamp's light, are light entities rendered by LightView (viewport/lights). Without a
// room: a studio light (procedural environment + one shadowed directional light) plus any light entities.
// LGT2: Solid mode (SPEC §34.5) replaces all of it with a headlight and a flat fill (SolidLighting); a rig's
// environment override applies to both. The exposure is set every frame by the post stack (camera exposure).
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo, useState } from 'react';
import { Color, LinearSRGBColorSpace, PMREMGenerator, type Texture } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { useAssets } from '../../app/assets.ts';
import { useDoc } from '../../app/editorStore.ts';
import { loadEnvironment } from '../../assets/hdriCache.ts';
import type { Rgb } from '../../rooms/lighting/kelvin.ts';
import { DEFAULT_PRESET, isPresetId, type LightingPreset, type PresetId } from '../../rooms/lighting/preset.ts';
import { loadPreset } from '../../rooms/lighting/presetCache.ts';
import { type ResolvedLighting, resolveLighting } from '../../rooms/lighting/resolve.ts';
import { useViewportLighting } from './lightingStore.ts';
import { useQualitySettings } from './quality.ts';
import { SolidLighting } from './SolidLighting.tsx';

RectAreaLightUniformsLib.init();

export function linearColor(rgb: Rgb): Color {
  return new Color().setRGB(rgb[0], rgb[1], rgb[2], LinearSRGBColorSpace);
}

export function ViewportLighting() {
  const hasRoom = useDoc((s) => s.doc.room !== null);
  const solid = !useQualitySettings().lights;
  return (
    <>
      {hasRoom ? <RoomLighting solid={solid} /> : <StudioLighting solid={solid} />}
      {solid && <SolidLighting />}
    </>
  );
}

function RoomLighting({ solid }: { solid: boolean }) {
  const resolved = useResolvedRoomLighting();
  useEnvironmentMap(resolved, solid);
  return null;
}

/** Loads the room's current preset and resolves it; the previous look stays until the new preset is loaded. */
function useResolvedRoomLighting(): ResolvedLighting | null {
  const room = useDoc((s) => s.doc.room);
  const settings = useDoc((s) => s.doc.lighting);
  const registry = useAssets((s) => s.registry);
  const asset = room && registry ? registry.get(room.assetId) : undefined;
  const presetId = isPresetId(settings.presetId) ? settings.presetId : DEFAULT_PRESET;
  const key = `lighting.${presetId}`;
  const url = asset && registry && asset.files[key] ? registry.url(asset, key) : null;
  const [preset, setPreset] = useState<LightingPreset | null>(null);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    loadPreset(url).then(
      (loaded) => alive && setPreset(loaded),
      (error: unknown) => console.warn(error),
    );
    return () => {
      alive = false;
    };
  }, [url]);

  const resolved = useMemo(
    () => (preset && asset?.room && url ? resolveLighting(preset, settings, asset.room) : null),
    [preset, asset, settings, url],
  );

  useEffect(() => {
    useViewportLighting.setState({ resolved, preset: resolved ? preset : null });
  }, [resolved, preset]);
  useEffect(() => () => useViewportLighting.setState({ resolved: null, preset: null }), []);
  return resolved;
}

function useEnvironmentMap(resolved: ResolvedLighting | null, solid: boolean): void {
  const get = useThree((s) => s.get);
  const registry = useAssets((s) => s.registry);
  const hdri = resolved ? registry?.get(resolved.environment.hdri) : undefined;
  const url = hdri && registry ? registry.url(hdri) : null;
  const intensity = resolved?.environment.intensity ?? 0.3;
  const rotation = resolved?.environment.rotationRad ?? 0;

  useEffect(() => {
    if (!url) return;
    const { gl, scene } = get();
    if (solid) {
      scene.environment = null;
      return;
    }
    let alive = true;
    loadEnvironment(gl, url).then(
      (texture: Texture) => {
        if (alive) scene.environment = texture;
      },
      (error: unknown) => console.warn(`Could not load the environment ${url}`, error),
    );
    return () => {
      alive = false;
    };
  }, [get, url, solid]);

  useEffect(() => {
    const { scene } = get();
    scene.environmentIntensity = intensity;
    scene.environmentRotation.set(0, rotation, 0);
  }, [get, intensity, rotation]);

  useEffect(() => () => {
    get().scene.environment = null;
  }, [get]);
}

const STUDIO_ENVIRONMENT = 0.6;

/** SPEC §20.1: the studio light per preset (environment, key light intensity, color and direction). */
const STUDIO_LOOKS: Readonly<Record<PresetId, { env: number; key: number; color: string; position: [number, number, number] }>> = {
  day: { env: STUDIO_ENVIRONMENT, key: 2.2, color: '#ffffff', position: [4, 8, 3] },
  golden: { env: 0.4, key: 2.4, color: '#ffc58a', position: [7, 3, 2] },
  overcast: { env: 0.85, key: 0.7, color: '#e8eef5', position: [2, 9, 2] },
  night: { env: 0.07, key: 0.55, color: '#8fa8ff', position: [-3, 7, 4] },
  moody: { env: 0.12, key: 1.8, color: '#ffd9b0', position: [5, 4, -2] },
};

/**
 * No room: a neutral studio light (B2's hemisphere + directional replaced per SPEC §34.1): a procedural
 * environment at moderate intensity and one soft shadowed directional light.
 */
function StudioLighting({ solid }: { solid: boolean }) {
  const get = useThree((s) => s.get);
  const override = useDoc((s) => s.doc.lighting.environmentOverride?.intensity ?? null);
  const presetId = useDoc((s) => s.doc.lighting.presetId);
  const look = STUDIO_LOOKS[isPresetId(presetId) ? presetId : DEFAULT_PRESET];

  useEffect(() => {
    if (solid) return;
    const { gl, scene } = get();
    const pmrem = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    scene.environment = env;
    scene.environmentRotation.set(0, 0, 0);
    return () => {
      scene.environment = null;
      env.dispose();
      pmrem.dispose();
    };
  }, [get, solid]);

  useEffect(() => {
    get().scene.environmentIntensity = override ?? look.env;
  }, [get, override, solid, look.env]);

  if (solid) return null;
  // LGT2: rigs that darken the room (flashlight, TV glow, party) dim the studio light with the environment.
  const dim = override === null ? 1 : Math.min(1, override / look.env);
  return (
    <directionalLight position={look.position} intensity={look.key * dim} color={look.color} castShadow shadow-mapSize={[2048, 2048]}
      shadow-camera-left={-8} shadow-camera-right={8} shadow-camera-top={8} shadow-camera-bottom={-8}
      shadow-bias={-0.0003} shadow-normalBias={0.02} shadow-radius={2} />
  );
}
