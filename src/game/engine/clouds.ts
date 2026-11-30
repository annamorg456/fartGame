// Fart clouds on the lean runtime (docs/EFFICIENCY_PLAN.md §4.2: "fart cloud (instanced soft sprites)"): one instanced
// mesh, a ring of 512 puffs, each a camera-facing quad with a soft round falloff, drifting and growing from where it was
// born, fading out over its life. A cloud is a burst of puffs at her hips, tinted by the kind (greenish, brownish, a
// faint yellow for the deadly ones). One program, no texture, no per-pixel noise. E3A (GAME_FEEDBACK 4): bursts
// are fewer, bigger puffs (about 2.6 times wider, hanging 8 to 12 s) and `trail` is the
// line of stink that keeps rising from her hips while his Sniff prompt is up. W5: a fart into a box (the glass head
// box, the closet) fills it: its puffs spread from her hips to points inside the box and hang there (no rise, no fading
// at the faces in it: a negative life marks them), longer, so the box hazes over as the gas builds up.
import {
  AdditiveBlending, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, NormalBlending, PlaneGeometry, type PerspectiveCamera, ShaderMaterial, Vector3, Vector4,
} from 'three';

const MAX = 512;
/** A puff's size (m, before it grows; the user: the clouds "way too small", two to three times E1's 0.16). */
const PUFF = 0.42;
/** How long a trail's wisp lasts (s). */
export const TRAIL_LIFE = 4.5;

/** A box a cloud fills (W5): its centre, half sizes in its own axes, its yaw (degrees). */
export interface FillBox {
  at: readonly [number, number, number];
  half: readonly [number, number, number];
  yaw: number;
}

/** A body the clouds keep off: its head, chest and hips as balls in the world (xyz, w the radius). */
export interface CloudBody {
  cloudBall(i: number, out: Vector4): boolean;
}

const BALL = new Vector3();

const VERTEX = /* glsl */ `
attribute vec4 iBirth;   // xyz start, w birth time
attribute vec4 iVel;     // xyz velocity, w life (s)
attribute vec4 iColor;   // rgb, a: size
uniform float time;
varying vec3 vAt;
varying float vHeld;
varying vec2 vUv;
varying vec4 vColor;
varying float vAlpha;
void main() {
	vUv = uv;
	float age = time - iBirth.w;
	// A negative life: a puff held in a box (W5).
	float held = step( iVel.w, 0.0 );
	float life = abs( iVel.w );
	float k = clamp( age / life, 0.0, 1.0 );
	float alive = step( 0.0, age ) * step( age, life );
	// Drift that slows down, a gentle rise.
	vec3 p = iBirth.xyz + iVel.xyz * ( 1.0 - exp( -age * 0.9 ) ) / 0.9 + vec3( 0.0, 0.035 * age * ( 1.0 - held ), 0.0 );
	float size = iColor.a * ( 0.35 + 1.6 * sqrt( k ) ) * alive;
	// Right at the lens it is faded out: no fill spent on it.
	float near = -( modelViewMatrix * vec4( p, 1.0 ) ).z;
	size *= step( mix( 0.3, 0.06, held ), near );
	vec4 mv = modelViewMatrix * vec4( p, 1.0 );
	mv.xy += position.xy * size;
	gl_Position = projectionMatrix * mv;
	vAt = mv.xyz;
	vHeld = held;
	vColor = iColor;
	// Puffs fade out right at the lens (no hard sprite edge over a close-up).
	// A held puff (a box's haze, filmed from close by) fades only right at the lens.
	vAlpha = alive * smoothstep( 0.0, 0.08, k ) * ( 1.0 - smoothstep( 0.55, 1.0, k ) ) * smoothstep( mix( 0.3, 0.06, held ), mix( 1.1, 0.3, held ), near )
		// A puff that fills the picture (a lens close over the couch) is thinner: the two of them stay readable.
		* mix( mix( 1.0, 0.28, smoothstep( 0.28, 0.75, size / max( near, 0.01 ) ) ), 1.0, held );
}`;

const FRAGMENT = /* glsl */ `
uniform float opacity;
/** The bodies near the cloud as balls in view space (his and hers: head, chest, hips): xyz, w the radius. */
uniform vec4 balls[ 6 ];
varying vec2 vUv;
varying vec4 vColor;
varying float vAlpha;
varying vec3 vAt;
varying float vHeld;
void main() {
	float d = length( vUv - 0.5 ) * 2.0;
	float a = ( 1.0 - smoothstep( 0.2, 1.0, d ) ) * vAlpha * opacity;
	// The flat sprite fades out before it reaches a body (E3Z: the puffs are wider than a head now; fading a puff by its
	// middle left the sprite's plane drawing hard-edged patches on hair and clothes). A box's held haze hangs at the
	// face: it only fades at the skin.
	float clear = 1.0;
	for ( int i = 0; i < 6; i ++ ) clear = min( clear, smoothstep( balls[ i ].w * mix( 1.0, 0.8, vHeld ), balls[ i ].w + mix( 0.15, 0.05, vHeld ), distance( vAt, balls[ i ].xyz ) ) );
	a *= clear;
	if ( a < 0.003 ) discard;
	gl_FragColor = vec4( vColor.rgb, a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

/** Tints by the studio's fart kinds (presets: fart-puff, big-cloud, silent-deadly). */
const TINTS: Record<string, [number, number, number]> = {
  puff: [0.62, 0.66, 0.42], long: [0.55, 0.52, 0.34], deadly: [0.68, 0.72, 0.3], silent: [0.6, 0.66, 0.38],
  sputter: [0.58, 0.55, 0.36], squeak: [0.66, 0.68, 0.48], wet: [0.5, 0.48, 0.32],
};

export class Clouds {
  readonly mesh: InstancedMesh;
  private readonly material: ShaderMaterial;
  private readonly birth: InstancedBufferAttribute;
  private readonly vel: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private next = 0;
  private time = 0;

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
      name: 'cloud', uniforms: { time: { value: 0 }, opacity: { value: 0.32 }, balls: { value: Array.from({ length: 6 }, () => new Vector4(0, -50, 0, 0.1)) } }, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      transparent: true, depthWrite: false, blending: NormalBlending,
    });
    this.mesh = new InstancedMesh(geo, this.material, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = 'clouds';
    void AdditiveBlending;
  }

  /** A cloud at `at` (her hips), blown toward `back` (her back, unit floor vector), of `kind`, `size` 0.5–2. */
  burst(at: Vector3, back: Vector3, kind: string, size = 1, delay = 0): void {
    const tint = TINTS[kind] ?? TINTS.puff!;
    const n = Math.round(7 + 8 * size);
    for (let i = 0; i < n; i++) {
      const k = this.next;
      this.next = (this.next + 1) % MAX;
      const spread = 0.22 + 0.25 * Math.random();
      const v = new Vector3(back.x * (0.25 + Math.random() * 0.35) + (Math.random() - 0.5) * spread, (Math.random() - 0.3) * 0.12, back.z * (0.25 + Math.random() * 0.35) + (Math.random() - 0.5) * spread);
      this.birth.setXYZW(k, at.x + (Math.random() - 0.5) * 0.06, at.y + (Math.random() - 0.5) * 0.06, at.z + (Math.random() - 0.5) * 0.06, this.time + delay + Math.random() * 0.5);
      this.vel.setXYZW(k, v.x, v.y, v.z, 8 + Math.random() * 4);
      const c = new Color(tint[0] * (0.92 + Math.random() * 0.16), tint[1] * (0.92 + Math.random() * 0.16), tint[2]);
      this.color.setXYZW(k, c.r, c.g, c.b, PUFF * size * (0.7 + Math.random() * 0.6));
    }
    this.birth.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.color.needsUpdate = true;
  }

  /** One wisp of the stink trail from `at` (her hips): a thin line rising and swaying a little off her back. */
  trail(at: Vector3, back: Vector3, kind: string): void {
    const tint = TINTS[kind] ?? TINTS.puff!;
    const k = this.next;
    this.next = (this.next + 1) % MAX;
    const sway = Math.sin(this.time * 2.1) * 0.05;
    this.birth.setXYZW(k, at.x + back.x * 0.1, at.y + (Math.random() - 0.5) * 0.04, at.z + back.z * 0.1, this.time);
    this.vel.setXYZW(k, back.x * 0.06 - back.z * sway, 0.3 + Math.random() * 0.06, back.z * 0.06 + back.x * sway, TRAIL_LIFE);
    // A shade deeper and greener than the cloud: the line reads against a wall.
    this.color.setXYZW(k, tint[0] * 0.72, tint[1] * 0.9, tint[2] * 0.55, 0.1 + Math.random() * 0.04);
    this.birth.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.color.needsUpdate = true;
  }

  /**
   * W5: a cloud that fills a box (`box`: its centre, half sizes and yaw): from `at` (her hips) every puff drifts to a
   * point inside the box and hangs there for 9 to 13 s, sized to the box.
   */
  fill(at: Vector3, box: FillBox, kind: string, size = 1, delay = 0): void {
    const tint = TINTS[kind] ?? TINTS.puff!;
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
      const c = new Color(tint[0] * this.tone[0] * (0.92 + Math.random() * 0.16), tint[1] * this.tone[1] * (0.92 + Math.random() * 0.16), tint[2] * this.tone[2]);
      this.color.setXYZW(k, c.r, c.g, c.b, puff * size * (0.7 + Math.random() * 0.6));
    }
    this.birth.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.color.needsUpdate = true;
  }

  /** The bodies puffs fade at (call every frame, the camera posed): his and hers, or null. */
  setBodies(camera: PerspectiveCamera, a: CloudBody | null, b: CloudBody | null): void {
    const balls = this.material.uniforms.balls!.value as Vector4[];
    [a, b].forEach((body, k) => {
      for (let i = 0; i < 3; i++) {
        const ball = balls[k * 3 + i]!;
        if (!body?.cloudBall(i, ball)) ball.set(0, -50, 0, 0.1);
        BALL.set(ball.x, ball.y, ball.z).applyMatrix4(camera.matrixWorldInverse);
        ball.set(BALL.x, BALL.y, BALL.z, ball.w);
      }
    });
  }

  update(dt: number): void {
    this.time += dt;
    this.material.uniforms.time!.value = this.time;
  }

  /** A tiny invisible burst so the program is part of the warm-up. */
  warm(): void {
    this.birth.setXYZW(0, 0, -50, 0, this.time);
    this.vel.setXYZW(0, 0, 0, 0, 0.1);
    this.color.setXYZW(0, 0, 0, 0, 0.001);
    this.birth.needsUpdate = true;
  }

  clear(): void {
    (this.birth.array as Float32Array).fill(-1000);
    this.birth.needsUpdate = true;
  }
}
