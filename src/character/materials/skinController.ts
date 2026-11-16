// The skin shading of one character (SPEC §39.1, SKIN1): owns the skin patch's uniforms, loads the body's bakes and
// detail map (shared per sex), swaps the close-up face texture in when asked, uploads the proxy capsules for the
// contact occlusion and evaluates the blood-flow flush at the scene time. Every change is a uniform write; the only
// recompile is the one when the detail normal map arrives. No React.
import type { MeshStandardMaterial, Texture } from 'three';
import type { ClipBlock, SceneEvent, TimelineLayer } from '../../animation/timeline/model.ts';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import type { Sex } from '../body/params.ts';
import type { Capsule } from '../proxy/capsules.ts';
import { flushAt } from './bloodFlow.ts';
import { extraAt } from '../../animation/reactions/extras.ts';
import { createSkinShading, patchSkin, SKIN_CAPSULES, SKIN_MASK_ALPHA, type SkinShading } from './skin.ts';
import { DEFAULT_SKIN_PARAMS, loadSkinDetail, loadSkinFace, type SkinInfo, type SkinParams, skinProfile } from './skinDetail.ts';

/** Detail normal strength (normalScale); the shader fades it out where its texels get smaller than a pixel. */
const DETAIL_STRENGTH = 0.5;
const BODY_LAYERS: readonly TimelineLayer[] = ['base', 'upper', 'head', 'additive'];

export interface CloseUpFace {
  set(texture: Texture | null, rect: SkinInfo['faceRect'] | null): void;
}

export class SkinController {
  readonly shading: SkinShading = createSkinShading();
  private info: SkinInfo | null = null;
  private face: Texture | null = null;
  private wantFace = false;
  private faceLoading = false;
  private disposed = false;
  private tone = '';
  private blocks: ClipBlock[] = [];
  private events: readonly SceneEvent[] = [];
  private smell: readonly ClipBlock[] = [];

  constructor(
    material: MeshStandardMaterial,
    private readonly source: BodyAssetSource,
    private readonly sex: Sex,
    private readonly closeUp: CloseUpFace,
  ) {
    patchSkin(material, this.shading);
    this.setParams(DEFAULT_SKIN_PARAMS);
    void loadSkinDetail(source, sex).then((detail) => {
      if (!detail || this.disposed) return;
      this.info = detail.info;
      this.shading.ssMaps.value = detail.maps;
      this.shading.ssZones.value = detail.zones;
      this.shading.ssHasMaps.value = 1;
      const image = detail.detail.image as { width?: number } | undefined;
      this.shading.ssDetailRes.value = image?.width ?? 512;
      material.normalMap = detail.detail;
      material.normalScale.set(DETAIL_STRENGTH, DETAIL_STRENGTH);
      material.needsUpdate = true;
      this.applyFace();
    });
  }

  /** Finish and Softness (the character's `skin`, keyframeable). */
  setParams(params: SkinParams): void {
    this.shading.ssFinish.value = params.finish;
    this.shading.ssSoftness.value = params.softness;
    this.shading.ssMaskAlpha.value = SKIN_MASK_ALPHA[0] + params.softness * SKIN_MASK_ALPHA[1];
  }

  /** Scatter profile from the skin tone (sRGB hex). */
  setTone(hex: string): void {
    if (hex === this.tone) return;
    this.tone = hex;
    const p = skinProfile(hex);
    this.shading.ssWrap.value.set(...p.wrap);
    this.shading.ssTransmit.value.set(...p.transmit);
  }

  /** Body Muscle slider (−1 … 1): deeper cavity for more definition. */
  setMuscle(muscle: number): void {
    this.shading.ssMuscle.value = Math.max(0, muscle);
  }

  /** Clip blocks of the body layers (exertion and emotion clips drive the flush). */
  setTimeline(layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>> | null | undefined): void {
    this.blocks = BODY_LAYERS.flatMap((layer) => [...(layers?.[layer] ?? [])]);
  }

  setEvents(events: readonly SceneEvent[] | undefined): void {
    this.events = events ?? [];
  }

  /** QR7 (§43.7): the smell reactions' markers (holding the breath reddens the face; the comic green face). */
  setSmell(markers: readonly ClipBlock[]): void {
    this.smell = markers;
  }

  /** The blood-flow flush at scene time t (and QR7's green face round `head`, world). */
  updateFlush(t: number, expressionAt: (t: number) => Readonly<Record<string, number>>, poseClipId: string, head?: { x: number; y: number; z: number }): void {
    const flush = flushAt(t, { expressionAt, blocks: this.blocks, poseClipId, events: this.events });
    if (!this.smell.length) {
      this.shading.ssFlush.value = flush;
      this.shading.ssGreen.value = 0;
      return;
    }
    this.shading.ssFlush.value = Math.max(flush, 0.9 * extraAt(this.smell, 'hold', t));
    const green = extraAt(this.smell, 'green', t);
    this.shading.ssGreen.value = head ? green : 0;
    if (head && green > 0) this.shading.ssGreenAt.value.set(head.x, head.y, head.z, 0.26);
  }

  /** World-space proxy capsules of the current pose (contact occlusion). */
  setCapsules(capsules: readonly Capsule[]): void {
    const { ssCapA, ssCapB, ssCapCount } = this.shading;
    const n = Math.min(SKIN_CAPSULES, capsules.length);
    for (let i = 0; i < n; i++) {
      const c = capsules[i]!;
      ssCapA.value[i]!.set(c.a[0], c.a[1], c.a[2], c.radius);
      ssCapB.value[i]!.set(c.b[0], c.b[1], c.b[2], c.radius);
    }
    ssCapCount.value = n;
  }

  /** The close-up face texture on (Final mode or a close camera) or off; it loads on the first request. */
  setCloseUp(on: boolean): void {
    if (on === this.wantFace) return;
    this.wantFace = on;
    if (on && !this.face && !this.faceLoading) {
      this.faceLoading = true;
      void loadSkinFace(this.source, this.sex).then((texture) => {
        this.faceLoading = false;
        if (this.disposed) return;
        this.face = texture;
        this.applyFace();
      });
    }
    this.applyFace();
  }

  dispose(): void {
    this.disposed = true;
  }

  private applyFace(): void {
    const on = this.wantFace && this.face !== null && this.info !== null;
    this.closeUp.set(on ? this.face : null, on ? this.info!.faceRect : null);
  }
}
