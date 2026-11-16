// Gas inside the gas mask's eye windows (SPEC §23.8, P7): a few stacked discs behind each window (the eye cup) drawn
// with a swirl shader: soft blobs orbiting inside the cup like confined particles, over a fog layer that fills the
// window from the bottom up with the fill level, in the gas's two colors. Object-space noise only (no screen-space
// noise, SPEC §34.7), a pure function of scene time and the level; the alpha stays below 0.8 so the eyes still show.
import { CircleGeometry, Color, DoubleSide, Group, Mesh, ShaderMaterial, Vector3 } from 'three';

const LAYERS = 3;

const vertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const fragment = /* glsl */ `
uniform float uTime;
uniform float uLevel;
uniform float uSwirl;
uniform float uSeed;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uTint;
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed * 17.0) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return v;
}

void main() {
  float r = length(vUv);
  if (r > 1.0 || uLevel <= 0.001) discard;
  // Swirl: rotate faster near the middle.
  float angle = uTime * (0.6 + 1.6 * uSwirl) * (1.2 - r);
  float c = cos(angle);
  float s = sin(angle);
  vec2 p = mat2(c, -s, s, c) * vUv;
  float fog = fbm(p * 2.2 + vec2(uSeed, uTime * 0.15));
  // Blobs orbiting inside the cup (the confined particles).
  float blobs = 0.0;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float orbit = 0.25 + 0.13 * fi;
    float speed = (0.7 + 0.25 * fi) * (0.5 + uSwirl) * (mod(fi, 2.0) < 0.5 ? 1.0 : -1.0);
    float a = uTime * speed + fi * 2.3 + uSeed;
    vec2 center = orbit * vec2(cos(a), sin(a));
    float d = length(vUv - center);
    blobs += exp(-d * d * 14.0) * (0.55 + 0.45 * noise(vec2(fi, uTime * 0.5)));
  }
  // Fills from the bottom: the surface rises with the level, wavy.
  float surface = -1.0 + 2.4 * uLevel + 0.18 * (fog - 0.5);
  float filled = smoothstep(surface + 0.12, surface - 0.12, vUv.y);
  float density = clamp(filled * (0.45 + 0.55 * fog) + blobs * 0.35 * uLevel, 0.0, 1.0);
  float edge = smoothstep(1.0, 0.82, r);
  float alpha = min(0.78, density * edge * (0.35 + 0.65 * uLevel));
  vec3 color = mix(uColorA, uColorB, clamp(fog * 1.2 - 0.1 + blobs * 0.2, 0.0, 1.0)) * uTint;
  gl_FragColor = vec4(min(color, vec3(4.0)), alpha);
}`;

export interface EyeFogState {
  time: number;
  level: number;
  swirl: number;
  colorA: Color;
  colorB: Color;
  tint: Vector3;
}

/** The gas discs of one mask (two eye cups, stacked layers), in the mask's local space. */
export class EyeFog {
  readonly group = new Group();
  private readonly materials: ShaderMaterial[] = [];
  private readonly geometry: CircleGeometry;

  constructor(eyes: ReadonlyArray<{ center: Vector3; normal: Vector3 }>, radius: number) {
    this.geometry = new CircleGeometry(radius * 0.96, 32);
    this.group.name = 'gas-mask-eye-fog';
    eyes.forEach((eye, e) => {
      for (let layer = 0; layer < LAYERS; layer++) {
        const material = new ShaderMaterial({
          vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, side: DoubleSide,
          uniforms: {
            uTime: { value: 0 }, uLevel: { value: 0 }, uSwirl: { value: 0 }, uSeed: { value: e * 3.1 + layer * 1.7 },
            uColorA: { value: new Color() }, uColorB: { value: new Color() }, uTint: { value: new Vector3(1, 1, 1) },
          },
        });
        this.materials.push(material);
        const mesh = new Mesh(this.geometry, material);
        mesh.userData.noPick = true;
        // Behind the glass, deeper layers further in (toward the eye).
        mesh.position.copy(eye.center).addScaledVector(eye.normal, -0.004 - layer * 0.005);
        mesh.lookAt(mesh.position.clone().add(eye.normal));
        mesh.renderOrder = 2 - layer;
        this.group.add(mesh);
      }
    });
    this.group.visible = false;
  }

  update(state: EyeFogState): void {
    this.group.visible = state.level > 0.004;
    if (!this.group.visible) return;
    this.materials.forEach((m, i) => {
      const u = m.uniforms as Record<string, { value: unknown }>;
      (u.uTime as { value: number }).value = state.time + i * 0.37;
      (u.uLevel as { value: number }).value = state.level * (1 - (i % LAYERS) * 0.18);
      (u.uSwirl as { value: number }).value = state.swirl;
      ((u.uColorA as { value: Color }).value).copy(state.colorA);
      ((u.uColorB as { value: Color }).value).copy(state.colorB);
      ((u.uTint as { value: Vector3 }).value).copy(state.tint);
    });
  }

  dispose(): void {
    this.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}
