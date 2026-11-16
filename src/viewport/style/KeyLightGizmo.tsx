// The anime key light gizmo (ANIME3, SPEC §46.4): while the Light group of the Anime panel is open (and the viewport
// draws Anime), an arrow at the scene's centre (the characters' bounds, where the rig aims) shows the key direction:
// the round handle sits on the light's side, the tip points the way the light travels. Dragging the handle aims the
// key on a sphere around the centre (Camera and World modes: azimuth and elevation, one transaction = one undo
// step). In Scene mode the key follows the room lighting: the arrow only shows it. Editor-only (never rendered,
// never styled).
import { type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { useRef, useState } from 'react';
import { type Group, Quaternion, Raycaster, Sphere, Vector2, Vector3 } from 'three';
import { useDoc } from '../../app/editorStore.ts';
import { setAnime, useKeyGizmo } from '../../app/styleActions.ts';
import { docs } from '../../document/store.ts';
import { keyAngles } from '../../style/anime/keyLight.ts';
import { useProfileValue } from '../lighting/quality.ts';
import { gizmo } from '../objects.ts';
import { EDITOR_HELPER } from '../offline/renderState.ts';
import { currentKeyDirection, keyCameraForward, keyCentre } from './AnimeLightRig.tsx';
import { animeSettingsFor } from './swap.ts';

/** Radius of the handle's sphere around the centre (m). */
const RADIUS = 1.1;
const COLOR = '#ffd166';
const HOT = '#fff1b8';
const UP = new Vector3(0, 1, 0);

export function KeyLightGizmo() {
  const shown = useKeyGizmo((s) => s.shown > 0);
  const anime = useProfileValue((p) => p.style) === 'anime';
  return shown && anime ? <KeyArrow /> : null;
}

const centre = new Vector3();
const dir = new Vector3();
const quaternion = new Quaternion();

function KeyArrow() {
  const group = useRef<Group>(null);
  const turn = useRef<Group>(null);
  const [hover, setHover] = useState(false);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const getState = useThree((s) => s.get);
  const mode = animeSettingsFor(useDoc((s) => s.doc.render.anime)).light.keyMode;

  // After the rig (0.846) computed this frame's key.
  useFrame(() => {
    const g = group.current;
    const t = turn.current;
    if (!g || !t) return;
    g.position.copy(keyCentre(centre));
    const d = currentKeyDirection(camera, scene);
    t.quaternion.copy(quaternion.setFromUnitVectors(UP, dir.set(d[0], d[1], d[2]).normalize()));
  }, 0.847);

  const onPointerDown = (e: ThreeEvent<PointerEvent>): void => {
    if (e.button !== 0 || mode === 'scene') return;
    e.stopPropagation();
    const centreNow = keyCentre(new Vector3());
    const sphere = new Sphere(centreNow, RADIUS);
    const ray = new Raycaster();
    const ndc = new Vector2();
    const rect = gl.domElement.getBoundingClientRect();
    const controls = getState().controls as unknown as { enabled: boolean } | null;
    const controlsWere = controls?.enabled ?? false;
    if (controls) controls.enabled = false;
    gizmo.hot = true;
    let began = false;
    const move = (ev: PointerEvent): void => {
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      // On the sphere when the ray hits it, else the point of the ray closest to the centre (the sphere's outline).
      const hit = ray.ray.intersectSphere(sphere, new Vector3()) ?? ray.ray.closestPointToPoint(centreNow, new Vector3());
      const d = hit.sub(centreNow);
      if (d.lengthSq() < 1e-8) return;
      d.normalize();
      const current = animeSettingsFor(docs.store.getState().doc.render.anime).light;
      const angles = keyAngles(current.keyMode, [d.x, d.y, d.z], keyCameraForward(camera));
      if (!angles) return;
      if (!began) {
        began = true;
        docs.transaction.begin('Aim the anime key', 'anime-key-aim');
      }
      setAnime({ light: angles }, 'Aim the anime key');
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (controls) controls.enabled = controlsWere;
      setTimeout(() => { gizmo.hot = false; }, 0);
      if (began) docs.transaction.commit();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const color = hover && mode !== 'scene' ? HOT : COLOR;
  return (
    <group ref={group} name="anime-key-gizmo" userData={{ [EDITOR_HELPER]: true, noPick: true }}>
      <group ref={turn}>
        <mesh position={[0, RADIUS * 0.55, 0]} renderOrder={20} raycast={() => undefined}>
          <cylinderGeometry args={[0.012, 0.012, RADIUS * 0.8, 8]} />
          <meshBasicMaterial color={COLOR} depthTest={false} transparent opacity={0.9} toneMapped={false} />
        </mesh>
        <mesh position={[0, 0.12, 0]} rotation={[Math.PI, 0, 0]} renderOrder={20} raycast={() => undefined}>
          <coneGeometry args={[0.045, 0.14, 14]} />
          <meshBasicMaterial color={COLOR} depthTest={false} transparent opacity={0.9} toneMapped={false} />
        </mesh>
        <mesh position={[0, RADIUS, 0]} renderOrder={21} onPointerDown={onPointerDown} onClick={(e) => e.stopPropagation()}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHover(true);
          }}
          onPointerOut={() => setHover(false)}>
          <sphereGeometry args={[0.07, 16, 12]} />
          <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.95} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}
