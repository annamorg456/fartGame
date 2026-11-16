// Blanket grips (SPEC §28.2, BL1): for the selected blanket, a cover grip on the fold line (drag along the bed: pull up
// or fold down), a fold grip on the fold band (drag up: a puffier fold) and a side-lift grip on each side hem (drag up:
// lift that edge). The grips sit on the live shape every frame. Each drag is one transaction (one undo step) and keys
// the value with Auto key on (the edit is an ordinary blanket command).
import { type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { type RefObject, useRef, useState } from 'react';
import { type Group, type Mesh, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { editBlankets } from '../../app/blanketActions.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import type { BlanketMesh } from '../../blanket/blanketMesh.ts';
import { type BedSupport, clamp01 } from '../../blanket/model.ts';
import { coverFromZ, foldLength, gripPoints } from '../../blanket/shape.ts';
import type { BlanketPatch } from '../../document/commands/blanket.ts';
import { docs } from '../../document/store.ts';
import type { BlanketEntity, Id } from '../../document/types.ts';
import { gizmo } from '../objects.ts';

type GripKind = 'cover' | 'fold' | 'left' | 'right';

const COLORS: Record<GripKind, string> = { cover: '#7cc4ff', fold: '#c792ea', left: '#ffb86b', right: '#ffb86b' };
const LABELS: Record<GripKind, string> = { cover: 'Blanket cover', fold: 'Blanket fold', left: 'Lift left side', right: 'Lift right side' };
const HOT = '#ffd166';
/** Meters of grip travel for the full 0–1 range of the fold and side lifts. */
const FOLD_TRAVEL = 0.15;
const LIFT_TRAVEL = 0.8;

interface Props {
  id: Id;
  blanket: BlanketMesh;
  support: BedSupport;
  group: RefObject<Group | null>;
}

export function BlanketHandles(props: Props) {
  return (
    <>
      {(['cover', 'fold', 'left', 'right'] as const).map((kind) => <Grip key={kind} kind={kind} {...props} />)}
    </>
  );
}

function shown(id: Id): BlanketEntity | null {
  const e = sceneAtPlayhead().entities[id];
  return e?.kind === 'blanket' ? e : null;
}

/** The new value of a grip's param for a drag from `start` to `now` (bed space). */
function dragPatch(kind: GripKind, from: BlanketEntity, support: BedSupport, start: Vector3, now: Vector3): BlanketPatch {
  if (kind === 'cover') {
    const foldZ = support.coverHeadZ + foldLength(support, from.cover);
    return { cover: coverFromZ(support, foldZ + (now.z - start.z)) };
  }
  if (kind === 'fold') return { fold: clamp01(from.fold + (now.y - start.y) / FOLD_TRAVEL) };
  const key = kind === 'left' ? 'sideLiftL' : 'sideLiftR';
  return { [key]: clamp01(from[key] + (now.y - start.y) / LIFT_TRAVEL) };
}

function Grip({ id, blanket, support, group, kind }: Props & { kind: GripKind }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const getState = useThree((s) => s.get);
  const mesh = useRef<Mesh>(null);
  const [hover, setHover] = useState(false);
  const local = useRef(new Vector3());

  useFrame(() => {
    const m = mesh.current;
    const g = group.current;
    const shape = blanket.shape;
    if (!m || !g || !shape) return;
    const p = gripPoints(shape, blanket.field)[kind];
    local.current.set(p[0]!, p[1]! + 0.03, p[2]!);
    m.position.copy(local.current).applyMatrix4(g.matrixWorld);
  }, 0.6);

  const onPointerDown = (e: ThreeEvent<PointerEvent>): void => {
    const g = group.current;
    const from = shown(id);
    if (e.button !== 0 || !g || !from || !mesh.current) return;
    e.stopPropagation();
    const startWorld = mesh.current.position.clone();
    const plane = new Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new Vector3()), startWorld);
    const ray = new Raycaster();
    const ndc = new Vector2();
    const rect = gl.domElement.getBoundingClientRect();
    const inverse = g.matrixWorld.clone().invert();
    const hitLocal = (x: number, y: number): Vector3 | null => {
      ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.ray.intersectPlane(plane, new Vector3());
      return hit ? hit.applyMatrix4(inverse) : null;
    };
    const start = hitLocal(e.nativeEvent.clientX, e.nativeEvent.clientY);
    if (!start) return;
    const controls = getState().controls as unknown as { enabled: boolean } | null;
    const controlsWere = controls?.enabled ?? false;
    if (controls) controls.enabled = false;
    gizmo.hot = true;
    let began = false;
    const move = (ev: PointerEvent): void => {
      const now = hitLocal(ev.clientX, ev.clientY);
      if (!now) return;
      if (!began) {
        began = true;
        docs.transaction.begin(LABELS[kind], `blanket:${id}:${kind}`);
      }
      editBlankets([id], dragPatch(kind, from, support, start, now), LABELS[kind]);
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

  return (
    <mesh ref={mesh} renderOrder={20} onPointerDown={onPointerDown} onClick={(e) => e.stopPropagation()}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
      }}
      onPointerOut={() => setHover(false)}>
      {kind === 'cover' ? <boxGeometry args={[0.16, 0.035, 0.05]} /> : <sphereGeometry args={[0.04, 14, 10]} />}
      <meshBasicMaterial color={hover ? HOT : COLORS[kind]} depthTest={false} transparent opacity={0.95} toneMapped={false} />
    </mesh>
  );
}
