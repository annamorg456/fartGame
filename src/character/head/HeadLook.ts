// The tintable look of one character's head (SPEC §5.5, §5.6): skin tone with the aged blend and the stubble and
// buzz overlays, iris color, brow style and color, and the shared card tint used by hair and beards; follow-up #45
// adds the makeup (lips, blush, upper lids) with its lazily loaded mask. Sync and cheap: every change is a uniform
// write or a visibility toggle.
import { Color, type MeshStandardMaterial, type SkinnedMesh, type Texture } from 'three';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import { AGE_BASE, type Sex } from '../body/params.ts';
import { cutoutMaterial } from '../materials/cutout.ts';
import { createEyeUniforms, createMouthUniforms, mouthLight, patchMouthInterior, setLidUniforms } from '../materials/eyes.ts';
import { type MakeupParams, makeupUniformValues } from '../materials/makeup.ts';
import { loadSkinMakeup } from '../materials/skinDetail.ts';
import {
  type CardUniforms, createCardUniforms, createIrisUniforms, createSkinUniforms, linearColor, patchCardTint, patchIris,
  patchSkinTint, type SkinUniforms,
} from '../materials/tint.ts';
import type { LidState } from './FaceDriver.ts';
import { BUZZ_STYLE_ID, browColor, type HairParams, type HeadParams } from './params.ts';

/** Linear mean of the neutral skin texture (0.8 sRGB): the tone color is divided by it. */
const SKIN_MEAN_LINEAR = 0.6038;
/** Age-look value (0–1) where the aged detail is fully blended in. */
const AGE_FULL = 1;

export class HeadLook {
  readonly hairUniforms: CardUniforms = createCardUniforms();
  readonly beardUniforms: CardUniforms = createCardUniforms();
  private readonly skinUniforms: SkinUniforms = createSkinUniforms();
  private readonly irisUniforms = createIrisUniforms();
  private readonly browUniforms: CardUniforms = createCardUniforms();
  private readonly brows: SkinnedMesh[] = [];
  private readonly color = new Color();
  /** QR5: the close-up eye shading (patched on by EyeGaze, which knows the eye geometry) and the mouth interior. */
  readonly eyeUniforms = createEyeUniforms();
  private readonly mouthUniforms = createMouthUniforms();
  /** Follow-up #45: the makeup last applied, whether any amount is on, and the mask's state. */
  private makeup: MakeupParams | null = null;
  private makeupWanted = false;
  private makeupMask: 'none' | 'loading' | 'ready' | 'missing' = 'none';

  constructor(
    private readonly skin: MeshStandardMaterial,
    parts: SkinnedMesh[],
    agedMap: Texture | null,
    own: <T extends { dispose(): void }>(item: T) => T,
  ) {
    patchSkinTint(skin, this.skinUniforms);
    this.skinUniforms.ssAgedMap.value = agedMap;
    for (const part of parts) {
      if (part.name === 'eyes') {
        const eyes = own((part.material as MeshStandardMaterial).clone());
        patchIris(eyes, this.irisUniforms);
        part.material = eyes;
      } else if (part.name.startsWith('eyebrows')) {
        const brow = own(cutoutMaterial(part.material as MeshStandardMaterial));
        patchCardTint(brow, this.browUniforms, false);
        part.material = brow;
        this.brows.push(part);
      } else if (part.name === 'eyelashes') {
        part.material = own(cutoutMaterial(part.material as MeshStandardMaterial));
      } else if (part.name === 'teeth' || part.name === 'tongue') {
        // QR5: a dark mouth interior (teeth never brighter than the face).
        const inner = own((part.material as MeshStandardMaterial).clone());
        patchMouthInterior(inner, this.mouthUniforms, part.name === 'teeth' ? 0.78 : 0.8);
        part.material = inner;
      }
    }
    // Older body assets have one "eyebrows" mesh; B6 assets have eyebrows_1 … eyebrows_4.
    this.brows.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** QR5: the lid lines for the eye shading and the jaw opening for the mouth interior (uniform writes). */
  setFaceShading(lids: LidState, jaw: number): void {
    setLidUniforms(this.eyeUniforms,
      { closure: lids.closure.l, wide: lids.wide.l, squint: lids.squint.l, down: lids.down.l },
      { closure: lids.closure.r, wide: lids.wide.r, squint: lids.squint.r, down: lids.down.r });
    this.mouthUniforms.ssMouthLight.value = mouthLight(jaw);
  }

  /** SKIN1: the close-up face texture over the head UV island (null = the base skin texture only). */
  setCloseUpFace(texture: Texture | null, rect: readonly [number, number, number, number] | null): void {
    const u = this.skinUniforms;
    u.ssFaceMap.value = texture;
    u.ssFaceOn.value = texture && rect ? 1 : 0;
    if (rect) u.ssFaceRect.value.set(rect[0], rect[1], rect[2], rect[3]);
  }

  /**
   * Follow-up #45 (§49.5): makeup at the playhead (uniform writes). The body's mask loads on the first non-zero amount
   * (renders wait for it through the load tracker); until it is there, and while every amount is 0, the flag is off.
   */
  setMakeup(params: MakeupParams, source: BodyAssetSource, sex: Sex): void {
    if (params === this.makeup) return;
    this.makeup = params;
    const v = makeupUniformValues(params);
    const u = this.skinUniforms;
    u.ssLips.value.fromArray(v.lips);
    u.ssCheeks.value.fromArray(v.cheeks);
    u.ssLids.value.fromArray(v.eyes);
    this.makeupWanted = v.on;
    if (v.on && this.makeupMask === 'none') {
      this.makeupMask = 'loading';
      void loadSkinMakeup(source, sex).then((mask) => {
        this.makeupMask = mask ? 'ready' : 'missing';
        if (mask) {
          u.ssMakeupMap.value = mask.texture;
          u.ssMakeupRect.value.set(mask.rect[0], mask.rect[1], mask.rect[2], mask.rect[3]);
        }
        u.ssMakeupOn.value = this.makeupWanted && mask ? 1 : 0;
      });
    }
    u.ssMakeupOn.value = v.on && this.makeupMask === 'ready' ? 1 : 0;
  }

  /** Age look (body slider, 0–1): blends in the aged skin detail above the 25-year base (SPEC §5.5). */
  setAge(age: number): void {
    const t = Math.min(1, Math.max(0, (age - AGE_BASE) / (AGE_FULL - AGE_BASE)));
    this.skinUniforms.ssAge.value = this.skinUniforms.ssAgedMap.value ? t * 0.85 : 0;
  }

  apply(head: HeadParams, hair: HairParams): void {
    this.skin.color.copy(linearColor(head.skin, this.color)).multiplyScalar(1 / SKIN_MEAN_LINEAR);
    linearColor(head.eyes, this.irisUniforms.ssIrisColor.value);

    const style = Math.min(Math.max(1, Math.round(head.brows.style)), Math.max(1, this.brows.length));
    this.brows.forEach((mesh, i) => {
      mesh.visible = this.brows.length === 1 || i === style - 1;
    });
    linearColor(browColor(head, hair), this.browUniforms.ssTint.value).multiplyScalar(0.85);

    linearColor(hair.color, this.hairUniforms.ssTint.value);
    this.hairUniforms.ssRoot.value = hair.rootDarkening;
    linearColor(hair.color, this.beardUniforms.ssTint.value).multiplyScalar(0.9);
    this.beardUniforms.ssRoot.value = 0.4;

    // Stubble and buzz cut: darker than the hair itself, because skin shows between the short hairs.
    const stubble = this.skinUniforms.ssStubbleColor.value;
    linearColor(hair.color, stubble).multiplyScalar(0.45);
    this.skinUniforms.ssStubble.value = head.stubble;
    linearColor(hair.color, this.skinUniforms.ssScalpColor.value).multiplyScalar(0.6);
    this.skinUniforms.ssScalp.value = hair.styleId === BUZZ_STYLE_ID ? 1 : 0;
  }
}
