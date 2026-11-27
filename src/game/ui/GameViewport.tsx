// The game's 3D view (docs/GAME_PLAN.md §12.1): the studio's viewport (src/viewport/Viewport.tsx) without the editor:
// the room, one view per document entity (no camera frustums), lighting and shadows, clouds and fog, soft tissue and
// cloth, the timeline sync, the scene-camera rig (sessions and cut scenes play the camera track through it), the post
// stack with adaptive quality and the loading screen. No orbit controls, gizmos, picking, menus or overlays: in free
// roam the game's own camera (world/GameCamera) drives the view. `children` run inside the canvas (the world driver).
import { Canvas } from '@react-three/fiber';
import type { ReactNode } from 'react';
import { useDoc } from '../../app/editorStore.ts';
import type { Id } from '../../document/types.ts';
import { AttachmentSync } from '../../viewport/AttachmentSync.tsx';
import { ViewportLighting } from '../../viewport/lighting/RoomLighting.tsx';
import { AdaptiveQuality } from '../../viewport/postfx/AdaptiveQuality.tsx';
import { PostFx } from '../../viewport/postfx/PostFx.tsx';
import { MemorySetup } from '../../viewport/memory/MemorySetup.tsx';
import { PropView } from '../../viewport/PropView.tsx';
import { PrankEmitters } from '../../viewport/pranks/PrankEmitters.tsx';
import { PrankSync } from '../../viewport/pranks/PrankSync.tsx';
import { GasMaskView } from '../../viewport/views/GasMaskView.tsx';
import { LeashView } from '../../viewport/views/LeashView.tsx';
import { TimelineSync } from '../../viewport/timeline/TimelineSync.tsx';
import { CameraRig } from '../../viewport/views/CameraRig.tsx';
import { CharacterView } from '../../viewport/views/CharacterView.tsx';
import { RoomView } from '../../viewport/views/RoomView.tsx';
import { LightView } from '../../viewport/lights/LightView.tsx';
import { ShadowBudget } from '../../viewport/lights/ShadowBudget.tsx';
import { ShadowPass } from '../../viewport/shadows/ShadowPass.tsx';
import { CellCulling } from '../../viewport/room/CellCulling.tsx';
import { EmitterView } from '../../viewport/views/EmitterView.tsx';
import { BlanketView } from '../../viewport/views/BlanketView.tsx';
import { ParticleDepth } from '../../viewport/particles/ParticleDepth.tsx';
import { SubdivDriver } from '../../viewport/subdiv/SubdivDriver.tsx';
import { SoftTissueDriver } from '../../viewport/softTissue/SoftTissueDriver.tsx';
import { SoftFurnitureDriver } from '../../viewport/soft/SoftFurnitureDriver.tsx';
import { ParticleFog } from '../../viewport/particles/ParticleFog.tsx';
import { TransientEmitters } from '../../viewport/particles/TransientEmitters.tsx';
import { SmellLineEmitters } from '../../viewport/particles/SmellLineEmitters.tsx';
import { EventEmitters } from '../../viewport/particles/EventEmitters.tsx';
import { ReleaseEmitters } from '../../viewport/particles/ReleaseEmitters.tsx';
import '../../viewport/lighting/stableShadows.ts';
import '../../character/morphs/morphTextures.ts';
import { LoadingHost } from '../../viewport/loading/LoadingHost.tsx';
import { installBvh } from '../../viewport/floorSnap/floorSnap.ts';
import { InvalidateHub } from '../../viewport/frames/InvalidateHub.tsx';
import { StyleSwap } from '../../viewport/style/StyleSwap.tsx';
import { PerfProbe } from '../../viewport/DevHud.tsx';

installBvh();

/** The studio's perf probe (GPU ms per pass, window.ssPerf) only when the page is opened with ?perf (lane LB's measures). */
const PERF_PROBE = new URLSearchParams(window.location.search).has('perf');

export function GameViewport({ children }: { children?: ReactNode }) {
  const order = useDoc((s) => s.doc.order);
  const hasRoom = useDoc((s) => s.doc.room !== null);
  return (
    <div className="game-viewport" data-testid="game-viewport">
      <Canvas
        shadows="percentage"
        dpr={[1, 2]}
        frameloop="demand"
        gl={{ stencil: true, antialias: false, preserveDrawingBuffer: false }}
        camera={{ position: [-3.2, 1.6, 1.0], fov: 60, near: 0.05, far: 300 }}
      >
        <color attach="background" args={['#0d0f13']} />
        <InvalidateHub />
        <TimelineSync />
        <ViewportLighting />
        <ShadowBudget />
        <StyleSwap />
        <ShadowPass />
        <CellCulling />
        {hasRoom && <RoomView />}
        {order.map((id) => <EntityView key={id} id={id} />)}
        <TransientEmitters />
        <EventEmitters />
        <SmellLineEmitters />
        <ReleaseEmitters />
        <PrankSync />
        <GasMaskView />
        <LeashView />
        <PrankEmitters />
        <ParticleFog />
        <SoftTissueDriver />
        <SoftFurnitureDriver />
        <SubdivDriver />
        <ParticleDepth />
        <AttachmentSync />
        <CameraRig />
        {children}
        <MemorySetup />
        <PostFx />
        <AdaptiveQuality />
        <LoadingHost />
        {PERF_PROBE && <PerfProbe />}
      </Canvas>
    </div>
  );
}

/** One view per entity kind; cameras have none in the game (the rig reads them from the document). */
function EntityView({ id }: { id: Id }) {
  const kind = useDoc((s) => s.doc.entities[id]?.kind);
  if (kind === 'character') return <CharacterView id={id} />;
  if (kind === 'camera') return null;
  if (kind === 'light') return <LightView id={id} />;
  if (kind === 'emitter') return <EmitterView id={id} />;
  if (kind === 'blanket') return <BlanketView id={id} />;
  return <PropView id={id} />;
}
