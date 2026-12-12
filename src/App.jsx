// The app: the 3D factory in a React Three Fiber canvas, with production-order and tag data shown in the scene and
// in panels.
import { MOUSE } from 'three';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { FactoryScene } from './scene/FactoryScene.jsx';
import { ControlsPanel } from './ui/ControlsPanel.jsx';
import { OrdersPanel } from './ui/OrdersPanel.jsx';
import { DetailPanel, ListingModal, BuildingStatus, LinePicker } from './ui/Overlays.jsx';
import { FactoryConfigDialog } from './ui/FactoryConfigDialog.jsx';
import { PeopleWindow } from './ui/PeopleWindow.jsx';
import { FlyOverlay } from './ui/FlyOverlay.jsx';
import { ShiftStrip } from './ui/ShiftStrip.jsx';
import { OperationsWindow } from './ui/OperationsWindow.jsx';
import { Dashboard } from './ui/Dashboard.jsx';
import { TvMode } from './ui/TvMode.jsx';
import { useUi } from './state/store.js';

export function App() {
  // while the dashboard or TV mode covers it, the 3D is drawn a few times a second only (FactoryScene)
  const covered = useUi((s) => s.page !== '3d');
  return (
    <>
      <Canvas
        shadows="percentage"
        camera={{ fov: 40, near: 0.05, far: 100, position: [-5.2, 1.4, 5.6] }}
        gl={{ antialias: true }}
        frameloop={covered ? 'demand' : 'always'}
      >
        {/* left: turn, middle or Shift + left: pan, wheel: zoom; the right button flies (src/factory/flyControls.js) */}
        <OrbitControls makeDefault enableDamping target={[-0.8, -0.3, 0]} mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: -1 }} />
        <FactoryScene />
      </Canvas>
      <OrdersPanel />
      <ControlsPanel />
      <DetailPanel />
      <ListingModal />
      <FactoryConfigDialog />
      <PeopleWindow />
      <OperationsWindow />
      <FlyOverlay />
      <BuildingStatus />
      <LinePicker />
      <ShiftStrip />
      <Dashboard />
      <TvMode />
    </>
  );
}
