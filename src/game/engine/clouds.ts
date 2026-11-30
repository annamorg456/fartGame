// Fart clouds on the lean runtime (docs/EFFICIENCY_PLAN.md §4.2: "fart cloud (instanced soft sprites)"): one instanced
// mesh, a ring of 512 puffs, each a camera-facing quad with a soft round falloff, drifting and growing from where it was
// born, fading out over its life. A cloud is a burst of puffs at her hips, tinted by the kind (greenish, brownish, a
// faint yellow for the deadly ones). One program, no texture, no per-pixel noise. E3A (GAME_FEEDBACK 4): bursts
// are fewer, bigger puffs (about 2.6 times wider, hanging 8 to 12 s) and `trail` is the
// line of stink that keeps rising from her hips while his Sniff prompt is up. W5: a fart into a box (the glass head
// box, the closet) fills it: its puffs spread from her hips to points inside the box and hang there (no rise, no fading
// at the faces in it: a negative life marks them), longer, so the box hazes over as the gas builds up. 2026-11-30 (the
// user: "it's too faint, and with the lightning it looks white ... needs to be green, or sometimes brown with deadly
// ones"): the tints are greens and browns as seen on screen, dimmed with the room (it is not lit: at full brightness in
// the night house it glowed pale), denser, with billowy edges (smooth noise in each puff's own space, so it moves with
// the puff); and `stink` keeps a wavy line of wisps rising from her hips after a fart, following her, thinning out.
// Later that day (the user: "it doesn't really resemble where it comes from. the cloud kinda starts too far back ... on a
// pov the smoke should be directly at the camera"): a girl's fart (`fart`) comes out where her bottom is, the way it points
// (character.ts buttPosition), as a jet that starts small. Pressed on a face it goes into it and out at the sides, and to
// his eyes in his own view. Puffs no longer stay 30 cm off every body: they are drawn in a pass of their own after the
// scene and fade by the scene's depth behind them (renderer.ts), so they touch bodies without a sprite's hard edge.
import {
  Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, NormalBlending, PlaneGeometry, type PerspectiveCamera, ShaderMaterial, SRGBColorSpace, type Texture, Vector2,
  Vector3, Vector4,
} from 'three';
import { LIGHT } from './materials.ts';

const MAX = 512;
/** A puff's size (m, before it grows; the user: the clouds "way too small", two to three times E1's 0.16). */
const PUFF = 0.42;
/** How long a trail's wisp lasts (s), seconds between two of them, and how long her hips keep smelling after a fart (s). */
export const TRAIL_LIFE = 4.2;
export const WISP_EVERY = 0.085;
export const STINK_HIPS = 20;
/** A burst's opacity; a box's held haze and the trail's wisps get HELD and WISP of it. */
const OPACITY = 0.5;
const HELD = '1.0';
const WISP = '1.2';

/** The nearest a puff at his own lens is drawn (m). */
const LENS_NEAR = '0.17';

/** A box a cloud fills (W5): its centre, half sizes in its own axes, its yaw (degrees). */
export interface FillBox {
  at: readonly [number, number, number];
  half: readonly [number, number, number];
  yaw: number;
}

/** A body the clouds stay thinner over: its head as a ball in the world (xyz, w the radius), so faces stay readable. */
export interface CloudBody {
  cloudBall(i: number, out: Vector4): boolean;
}

/** Where a fart comes out (her bottom), which way, her left-right axis; a face close to it; his own view's camera, in it. */
export interface FartFrom {
  at: Vector3;
  dir: Vector3;
  side: Vector3;
  face?: Vector3 | null;
  lens?: PerspectiveCamera | null;
}

/** A face this near her bottom (m) is pressed on it: the gas goes into it and out at the sides. */
export const PRESSED = 0.2;
/** A face this near, in front of it, gets the gas blown at it. */
const AIMED = 1.2;
const AIMED_COS = Math.cos((75 * Math.PI) / 180);

/** How a fart leaves: free (the way it points), aimed at a face a little way off, or pressed on one. */
export function fartWay(f: Pick<FartFrom, 'at' | 'dir' | 'face'>): 'free' | 'aimed' | 'pressed' {
  if (!f.face) return 'free';
  const d = f.face.distanceTo(f.at);
  if (d < PRESSED) return 'pressed';
  if (d > AIMED) return 'free';
  return TO.copy(f.face).sub(f.at).divideScalar(d).dot(f.dir) > AIMED_COS ? 'aimed' : 'free';
}

/** What every cloud is drawn with this frame: the scene's depth behind it (Medium, High), the lens, his own view. */
export const CLOUD_FRAME = {
  tDepth: { value: null as Texture | null },
  soft: { value: 0 },
  res: { value: new Vector2(1, 1) },
  camera: { value: new Vector2(0.05, 120) },
  pov: { value: 0 },
};

const BALL = new Vector3();
const AT = new Vector3();
const BACK = new Vector3();
const TO = new Vector3();
const V = new Vector3();
const P = new Vector3();
const E = [new Vector3(), new Vector3(), new Vector3()] as const;

const VERTEX = /* glsl */ `
attribute vec4 iBirth;   // xyz start, w birth time
attribute vec4 iVel;     // xyz velocity, w life (s)
attribute vec4 iColor;   // rgb, a: size
uniform float time;
uniform float pov;
varying vec3 vAt;
varying float vHeld;
varying vec2 vUv;
varying vec4 vColor;
varying float vAlpha;
varying float vWisp;
varying float vSeed;
varying float vLens;
void main() {
	vUv = uv;
	float age = time - iBirth.w;
	// A negative life: a puff held in a box (W5). A negative size: a wisp of the trail. Both: one at his own lens.
	float held = step( iVel.w, 0.0 );
	float wisp = step( iColor.a, 0.0 );
	float lens = held * wisp;
	held -= lens;
	wisp -= lens;
	vLens = lens;
	float close = max( held, wisp );
	vSeed = fract( iBirth.w * 7.13 + iBirth.x * 13.7 + iBirth.z * 5.3 ) * 40.0;
	float life = abs( iVel.w );
	float k = clamp( age / life, 0.0, 1.0 );
	float alive = step( 0.0, age ) * step( age, life );
	// Drift that slows down, a gentle rise.
	vec3 p = iBirth.xyz + iVel.xyz * ( 1.0 - exp( -age * 0.9 ) ) / 0.9 + vec3( 0.0, 0.035 * age * ( 1.0 - max( held, lens ) ), 0.0 );
	// The trail rises all its life in a wave: wisps born one after the other swing together, so they read as one line.
	float swing = 0.015 + 0.03 * age;
	float phase = 1.9 * age - 2.3 * iBirth.w;
	p += wisp * vec3( sin( phase ) * swing, 0.17 * age, cos( phase * 0.83 ) * swing );
	// It comes out small and swells.
	float size = abs( iColor.a ) * mix( 0.2 + 1.75 * sqrt( k ), 0.75 + 1.5 * k, wisp ) * alive;
	// Right at the lens it is faded out: no fill spent on it (in his own view it comes at his eyes).
	float near = -( modelViewMatrix * vec4( p, 1.0 ) ).z;
	close = max( max( close, pov ), lens );
	size *= step( mix( 0.3, 0.02, close ), near );
	vec4 mv = modelViewMatrix * vec4( p, 1.0 );
	// At his own lens: never nearer than this, so it fills the view and does not pop.
	float reach = max( near, ${LENS_NEAR} );
	mv.xyz *= mix( 1.0, reach / max( near, 0.02 ), lens );
	mv.xy += position.xy * size;
	gl_Position = projectionMatrix * mv;
	// At his own lens it is in front of everything, whatever touches him (the Low tier draws it against the scene's depth).
	gl_Position.z = mix( gl_Position.z, -0.99 * gl_Position.w, lens );
	vAt = mv.xyz;
	vHeld = held;
	vWisp = wisp;
	vColor = iColor;
	// Puffs fade out right at the lens (no hard sprite edge over a close-up).
	// A held puff (a box's haze, filmed from close by) fades only right at the lens.
	float lensed = max( held, pov );
	vAlpha = alive * smoothstep( 0.0, 0.025, k ) * ( 1.0 - smoothstep( 0.55, 1.0, k ) ) * smoothstep( mix( 0.2, 0.05, lensed ), mix( 0.6, 0.2, lensed ), near )
		// A puff that fills the picture (a lens close over the couch) is thinner: the two of them stay readable.
		* mix( mix( 1.0, mix( 0.36, 0.3, pov ), smoothstep( 0.32, mix( 1.0, 1.6, pov ), size / max( near, 0.01 ) ) ), 1.0, held );
	// Right at her hips the line starts at once, and thins as it climbs.
	vAlpha = mix( vAlpha, alive * smoothstep( 0.0, 0.03, k ) * ( 1.0 - smoothstep( 0.3, 1.0, k ) ) * smoothstep( 0.06, 0.3, near ), wisp );
	vAlpha = mix( vAlpha, alive * smoothstep( 0.0, 0.05, k ) * ( 1.0 - smoothstep( 0.3, 1.0, k ) ) * mix( 1.0, 0.5, smoothstep( 0.6, 2.2, size / reach ) ), lens );
}`;

const FRAGMENT = /* glsl */ `
uniform float opacity;
uniform float exposure;
/** The heads near the cloud as balls in view space: xyz, w the radius. */
uniform vec4 balls[ 6 ];
/** The scene's depth behind it (soft 1), the drawing's size, the lens's near and far; a haze of its own over everything (flat 1). */
uniform sampler2D tDepth;
uniform float soft;
uniform float flatHaze;
uniform float pov;
uniform vec2 res;
uniform vec2 camera;
varying vec2 vUv;
varying vec4 vColor;
varying float vAlpha;
varying vec3 vAt;
varying float vHeld;
varying float vWisp;
varying float vSeed;
varying float vLens;
float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float smoke( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
void main() {
	float d = length( vUv - 0.5 ) * 2.0;
	if ( d > 1.0 ) discard;
	// Billows: the puff's edge eaten by smooth noise in its own space (a wisp and a box's haze stay soft).
	vec2 q = vUv * 2.6 + vSeed;
	float n = smoke( q ) * 0.65 + smoke( q * 2.1 + 7.7 ) * 0.35;
	float body = 1.0 - smoothstep( 0.1, 1.0, d + ( 0.5 - n ) * 0.8 * ( 1.0 - 0.6 * max( vHeld, vWisp ) ) * ( 1.0 - d ) * 2.0 );
	float share = mix( mix( 1.0, ${HELD}, vHeld ), ${WISP}, vWisp );
	// Thick in its billows, thin between them: what is behind shows through.
	float a = min( body * vAlpha * mix( opacity * share, 0.5, vLens ) * mix( smoothstep( 0.22, 0.75, n ) * 1.5, 0.9, 0.5 * max( vHeld, vWisp ) ), 0.8 );
	// Against what is behind it the flat sprite fades by how far off that is (E3Z: cut by it, it drew hard-edged patches
	// on hair and clothes): close to the lens over less.
	if ( soft > 0.5 && flatHaze < 0.5 && vLens < 0.5 ) {
		float d = texture2D( tDepth, gl_FragCoord.xy / res ).x;
		float z = camera.x * camera.y / ( ( camera.y - camera.x ) * d - camera.y );
		float range = mix( mix( 0.1, 0.06, vHeld ), 0.03, vWisp ) * clamp( -vAt.z / 0.9, 0.12, 1.0 );
		a *= smoothstep( 0.0, range, vAt.z - z );
	}
	// Thinner over a face (not in his own view: it is at his eyes): it stays readable.
	float clear = 1.0;
	for ( int i = 0; i < 6; i ++ ) clear = min( clear, mix( mix( 0.55, 0.75, vHeld ), 1.0, smoothstep( balls[ i ].w * 0.7, balls[ i ].w + 0.04, distance( vAt, balls[ i ].xyz ) ) ) );
	a *= mix( clear, 1.0, max( max( pov, vWisp ), vLens ) );
	if ( a < 0.003 ) discard;
	// Not lit: it dims with the room (by day it stops short of it: pure greens turned neon), its tops lighter and its
	// folds darker, so it has a body.
	gl_FragColor = vec4( vColor.rgb * min( exposure, 0.85 ) * ( 0.5 + 0.55 * n + 0.4 * vUv.y * ( 1.0 - vWisp ) ), a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

/** Tints by the studio's fart kinds, as seen on screen (sRGB): greens; a deadly one is green or brown. */
const TINTS: Readonly<Record<string, readonly [number, number, number]>> = {
  puff: [0.5, 0.62, 0.24], long: [0.48, 0.58, 0.22], deadly: [0.46, 0.62, 0.16], silent: [0.43, 0.6, 0.28],
  sputter: [0.51, 0.57, 0.22], squeak: [0.55, 0.65, 0.29], wet: [0.5, 0.52, 0.22],
};
const BROWN: readonly [number, number, number] = [0.5, 0.36, 0.16];
/** How often a deadly one is brown. */
export const BROWN_SHARE = 0.5;

/** A fart's colour (sRGB 0-1): its kind's green, or brown for some of the deadly ones (`roll` 0-1). */
export function fartTint(kind: string, roll: number): readonly [number, number, number] {
  // 'brown': always (her parting shot under the duvet at bedtime).
  return kind === 'brown' || (kind === 'deadly' && roll < BROWN_SHARE) ? BROWN : (TINTS[kind] ?? TINTS.puff!);
}

/** A smell that keeps coming from somebody's hips: where they are now (false: not to be seen), its kind, the time left. */
export type StinkSource = (at: Vector3, back: Vector3) => boolean;
interface Stink {
  source: StinkSource;
  kind: string;
  left: number;
  seconds: number;
  next: number;
}

/** How strong the line from her hips still is (1 fresh, 0 gone): full for the first half, then thinning out. */
export const stinkStrength = (left: number, seconds: number): number => Math.max(0, Math.min(1, (left / Math.max(0.01, seconds)) * 2));

export class Clouds {
  readonly mesh: InstancedMesh;
  private readonly material: ShaderMaterial;
  private readonly birth: InstancedBufferAttribute;
  private readonly vel: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private next = 0;
  private time = 0;
  /** Each kind's colour now: rolled at a fart (its follow-up puffs and its trail keep it). */
  private readonly tints = new Map<string, Color>();
  private readonly stinks = new Map<string, Stink>();

  /** `tone`: a filled box's tint times this (the dutch oven's thin puffs read grey close up). */
  constructor(private readonly tone: readonly [number, number, number] = [1, 1, 1]) {
    const geo = new PlaneGeometry(1, 1);
    this.birth = new InstancedBufferAttribute(new Float32Array(MAX * 4).fill(-1000), 4).setUsage(DynamicDrawUsage);
    this.vel = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(DynamicDrawUsage);
    this.color = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(DynamicDrawUsage);
    geo.setAttribute('iBirth', this.birth);
    geo.setAttribute('iVel', this.vel);
    geo.setAttribute('iColor', this.color);
    this.material = new ShaderMaterial({
      name: 'cloud', uniforms: { ...CLOUD_FRAME, flatHaze: { value: 0 }, time: { value: 0 }, opacity: { value: OPACITY }, exposure: LIGHT.exposure, balls: { value: Array.from({ length: 6 }, () => new Vector4(0, -50, 0, 0.1)) } }, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      transparent: true, depthWrite: false, blending: NormalBlending,
    });
    this.mesh = new InstancedMesh(geo, this.material, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = 'clouds';
  }

  /** The colour of a fart of `kind` (linear); `fresh`: a new fart (a deadly one rolls green or brown). */
  private tint(kind: string, fresh: boolean): Color {
    const known = this.tints.get(kind);
    if (known && !fresh) return known;
    const c = new Color().setRGB(...fartTint(kind, Math.random()), SRGBColorSpace);
    this.tints.set(kind, c);
    return c;
  }

  private put(at: Vector3, v: Vector3, born: number, life: number, tint: Color, size: number): void {
    const k = this.next;
    this.next = (this.next + 1) % MAX;
    this.birth.setXYZW(k, at.x, at.y, at.z, born);
    this.vel.setXYZW(k, v.x, v.y, v.z, life);
    const shade = 0.7 + Math.random() * 0.5;
    this.color.setXYZW(k, tint.r * shade, tint.g * shade, tint.b * shade, size);
  }

  /**
   * A girl's fart, out of her bottom (`f`): free, a jet the way it points that opens and rises; at a face a little way off,
   * blown at it; pressed on a face (the sessions), into it and hanging there, out at both sides of her, and a little up
   * along them (never backwards: with two girls back to back that is into the other one). In his own view (`f.lens`) it
   * comes at his eyes too.
   */
  fart(f: FartFrom, kind: string, size = 1, delay = 0): void {
    const tint = this.tint(kind, size > 0.6);
    const way = fartWay(f);
    const n = Math.round((way === 'pressed' ? 11 : 10) + 8 * size);
    const stream = 0.45 + 0.4 * size;
    const r = (): number => Math.random() - 0.5;
    const now = this.time + delay;
    const far = f.face ? f.face.distanceTo(f.at) : 1;
    for (let i = 0; i < n; i++) {
      const share = (i + 0.5) / n;
      const born = now + share * stream + Math.random() * 0.08;
      const life = 8 + Math.random() * 4;
      P.copy(f.at).addScaledVector(f.dir, 0.015);
      if (way === 'pressed') {
        const roll = (i * 0.618) % 1;
        const s = i % 2 ? 1 : -1;
        if (roll < 0.48) {
          // Out at her sides, low, round his head.
          P.addScaledVector(f.side, s * 0.09);
          V.copy(f.side).multiplyScalar(s * (0.3 + 0.45 * Math.random()));
          V.x += r() * 0.14;
          V.z += r() * 0.14;
          V.y += 0.06 * Math.random() - 0.02;
          this.put(P, V, born, life, tint, PUFF * size * (0.6 + Math.random() * 0.7));
        } else if (roll < 0.93) {
          // Into him: it hangs round his head, on both sides of it and over its top (her thighs hide what is at his nose).
          V.copy(f.face!).lerp(f.at, 1.2 * Math.random()).addScaledVector(f.side, s * (0.1 + 0.14 * Math.random()));
          V.x += r() * 0.12;
          V.y += r() * 0.1 - 0.03;
          V.z += r() * 0.12;
          V.sub(P).multiplyScalar(0.9 + 0.5 * Math.random());
          this.put(P, V, born, life * 0.9, tint, PUFF * size * (0.42 + Math.random() * 0.42));
        } else {
          // A little up along her sides.
          P.addScaledVector(f.side, s * 0.12);
          V.copy(f.side).multiplyScalar(s * (0.12 + 0.14 * Math.random()));
          V.y += 0.14 + 0.14 * Math.random();
          this.put(P, V, born, life, tint, PUFF * size * (0.4 + Math.random() * 0.5));
        }
        continue;
      }
      V.copy(f.dir);
      if (way === 'aimed') V.lerp(TO.copy(f.face!).sub(f.at).normalize(), 0.75).normalize();
      // A jet: the first puffs the fastest, opening as it goes.
      // Blown at him it hangs at his face and a little past it.
      const speed = way === 'aimed' ? far * (0.35 + 0.85 * Math.random()) : 0.3 + 0.4 * Math.random();
      const open = 0.12 + 0.2 * Math.random();
      V.multiplyScalar(speed);
      V.x += r() * open;
      V.z += r() * open;
      V.y += r() * open * 0.6 + 0.03;
      this.put(P, V, born, life, tint, PUFF * size * (0.5 + Math.random() * 0.75));
    }
    this.birth.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.color.needsUpdate = true;
    if (f.lens && way !== 'free') this.atLens(P.copy(f.at).addScaledVector(f.dir, 0.02), f.lens, kind, size, delay);
  }

  /** In his own view (the lens `camera`): from `at` (her bottom) right at his eyes, spreading over what he sees, for a few seconds. */
  atLens(at: Vector3, camera: PerspectiveCamera, kind: string, size: number, delay = 0): void {
    const tint = this.tint(kind, false);
    const [right, up, back] = E;
    camera.matrixWorld.extractBasis(right, up, back);
    const n = Math.round(8 + 7 * size);
    const stream = 0.36 + 0.32 * size;
    const now = this.time + delay;
    P.copy(at);
    for (let i = 0; i < n; i++) {
      const share = (i + 0.5) / n;
      TO.setFromMatrixPosition(camera.matrixWorld).addScaledVector(back, -(0.2 + 0.1 * Math.random()))
        .addScaledVector(right, (Math.random() - 0.5) * 0.34).addScaledVector(up, (Math.random() - 0.62) * 0.26);
      V.copy(TO).sub(P).multiplyScalar(1.1 + 0.5 * Math.random());
      // A negative life and a negative size: one at his own lens.
      this.put(P, V, now + share * stream, -(3.2 + Math.random() * 1.8), tint, -(0.07 + 0.07 * Math.random()) * (0.7 + 0.4 * size));
    }
    this.birth.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.color.needsUpdate = true;
  }

  /** A cloud let out at `at` toward `back` (a leak at a hem, a mask's port), of `kind`, `size` 0.2–2. */
  burst(at: Vector3, back: Vector3, kind: string, size = 1, delay = 0): void {
    const tint = this.tint(kind, size > 0.6);
    const n = Math.round(7 + 8 * size);
    for (let i = 0; i < n; i++) {
      const k = this.next;
      this.next = (this.next + 1) % MAX;
      const spread = 0.22 + 0.25 * Math.random();
      const v = new Vector3(back.x * (0.1 + Math.random() * 0.3) + (Math.random() - 0.5) * spread, (Math.random() - 0.3) * 0.12, back.z * (0.1 + Math.random() * 0.3) + (Math.random() - 0.5) * spread);
      // Off her bottom, not out of her middle.
      this.birth.setXYZW(k, at.x + back.x * 0.12 + (Math.random() - 0.5) * 0.06, at.y + (Math.random() - 0.5) * 0.06, at.z + back.z * 0.12 + (Math.random() - 0.5) * 0.06, this.time + delay + Math.random() * 0.5);
      this.vel.setXYZW(k, v.x, v.y, v.z, 8 + Math.random() * 4);
      const shade = 0.7 + Math.random() * 0.5;
      this.color.setXYZW(k, tint.r * shade, tint.g * shade, tint.b * shade, PUFF * size * (0.55 + Math.random() * 0.8));
    }
    this.birth.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.color.needsUpdate = true;
  }

  /** One wisp of the stink trail from `at` (her hips): part of a wavy line rising off her bottom (`strength` 0-1). */
  private wisp(at: Vector3, back: Vector3, kind: string, strength: number): void {
    const tint = this.tint(kind, false);
    const k = this.next;
    this.next = (this.next + 1) % MAX;
    this.birth.setXYZW(k, at.x + back.x * 0.03, at.y + back.y * 0.03, at.z + back.z * 0.03, this.time);
    this.vel.setXYZW(k, back.x * 0.05, 0.12, back.z * 0.05, TRAIL_LIFE * (0.55 + 0.45 * strength));
    // A shade deeper than the cloud: the line reads against a wall. A negative size: a wisp.
    this.color.setXYZW(k, tint.r * 0.8, tint.g * 0.85, tint.b * 0.7, -(0.06 + 0.05 * strength) * (0.8 + Math.random() * 0.4));
    this.birth.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.color.needsUpdate = true;
  }

  /**
   * Her hips keep smelling after a fart (the user: "the fart should also remain a little bit from her hips, a trail going
   * up indicating the stinky hips for him to smell"): wisps from where `source` says they are, for `seconds`, thinning
   * out over the second half. One per `id` (a new fart starts it again).
   */
  stink(id: string, source: StinkSource, kind: string, seconds = STINK_HIPS): void {
    this.stinks.set(id, { source, kind, left: seconds, seconds, next: 0.5 });
  }

  /** How many smells are in the air. */
  get stinking(): number {
    return this.stinks.size;
  }

  /**
   * W5: a cloud that fills a box (`box`: its centre, half sizes and yaw): from `at` (her hips) every puff drifts to a
   * point inside the box and hangs there for 9 to 13 s, sized to the box.
   */
  fill(at: Vector3, box: FillBox, kind: string, size = 1, delay = 0): void {
    const tint = this.tint(kind, delay === 0);
    const n = Math.round(14 + 10 * size);
    const a = (box.yaw * Math.PI) / 180;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const puff = Math.min(0.26, Math.min(box.half[0], box.half[1], box.half[2]) * 0.5);
    for (let i = 0; i < n; i++) {
      const k = this.next;
      this.next = (this.next + 1) % MAX;
      // A point inside the box (its own axes, then the world's: three's yaw about +Y).
      const lx = (Math.random() * 2 - 1) * box.half[0] * 0.85;
      const ly = (Math.random() * 2 - 1) * box.half[1] * 0.85;
      const lz = (Math.random() * 2 - 1) * box.half[2] * 0.85;
      const tx = box.at[0] + lx * cos + lz * sin;
      const ty = box.at[1] + ly;
      const tz = box.at[2] - lx * sin + lz * cos;
      // The drift's end is birth + velocity / 0.9 (the shader's easing): it reaches the point and stays.
      this.birth.setXYZW(k, at.x, at.y, at.z, this.time + delay + Math.random() * 0.8);
      this.vel.setXYZW(k, (tx - at.x) * 0.9, (ty - at.y) * 0.9, (tz - at.z) * 0.9, -(9 + Math.random() * 4));
      const shade = 0.9 + Math.random() * 0.2;
      this.color.setXYZW(k, tint.r * this.tone[0] * shade, tint.g * this.tone[1] * shade, tint.b * this.tone[2] * shade, puff * size * (0.7 + Math.random() * 0.6));
    }
    this.birth.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.color.needsUpdate = true;
  }

  /** The heads puffs stay thinner over (call every frame, the camera posed): his and the girls', at most 6. */
  setBodies(camera: PerspectiveCamera, bodies: ReadonlyArray<CloudBody | null | undefined>): void {
    const balls = this.material.uniforms.balls!.value as Vector4[];
    balls.forEach((ball, k) => {
      if (!bodies[k]?.cloudBall(0, ball)) ball.set(0, -50, 0, 0.1);
      BALL.set(ball.x, ball.y, ball.z).applyMatrix4(camera.matrixWorldInverse);
      ball.set(BALL.x, BALL.y, BALL.z, ball.w);
    });
  }

  update(dt: number): void {
    this.time += dt;
    this.material.uniforms.time!.value = this.time;
    for (const [id, s] of this.stinks) {
      s.left -= dt;
      if (s.left <= 0) {
        this.stinks.delete(id);
        continue;
      }
      s.next -= dt;
      if (s.next > 0) continue;
      s.next = WISP_EVERY;
      if (s.source(AT, BACK)) this.wisp(AT, BACK, s.kind, stinkStrength(s.left, s.seconds));
    }
  }

  /** A tiny invisible burst so the program is part of the warm-up. */
  warm(): void {
    this.birth.setXYZW(0, 0, -50, 0, this.time);
    this.vel.setXYZW(0, 0, 0, 0, 0.1);
    this.color.setXYZW(0, 0, 0, 0, 0.001);
    this.birth.needsUpdate = true;
  }

  clear(): void {
    this.stinks.clear();
    (this.birth.array as Float32Array).fill(-1000);
    this.birth.needsUpdate = true;
  }
}
