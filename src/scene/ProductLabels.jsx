// Production-order labels on the products: each engine on the line carries its own label (serial number, order,
// current operation, progress), wherever it is carried. The selected order's engines are ringed and emphasised.
import { Html } from '@react-three/drei';
import { useState } from 'react';
import { Follow } from './Follow.jsx';
import { useOrders, useUi } from '../state/store.js';
import { passWheel } from './passWheel.js';

// engine-local centre: the engine group's origin is at the intake; its axis runs 4 units along world +X
const CENTRE = [2, 0, 0];

function ProductLabel({ product }) {
  const [level, setLevel] = useState(2);
  const esn = product.state()?.esn;
  const unit = useOrders((s) => (esn != null ? s.units[esn] : null));
  const ops = useOrders((s) => s.lines[product.lineId]?.operations);
  const selectedOrder = useUi((s) => s.selectedOrder);
  const showLabels = useUi((s) => s.labels.orders);
  if (!unit) return null;
  const mine = selectedOrder === unit.orderNo;
  const dim = selectedOrder && !mine;
  const op = unit.slot >= 0 ? ops?.[unit.slot] : null;
  const state = unit.moving ? 'moving' : unit.slot < 0 ? 'queued' : unit.progress >= 1 ? 'done' : 'work';
  return (
    <>
      <Follow object={product.engine} offset={[CENTRE[0], -1.27, 0]} always>
        {mine && (
          <mesh rotation-x={-Math.PI / 2}>
            <ringGeometry args={[2.35, 2.55, 48]} />
            <meshBasicMaterial color="#4fc3ff" transparent opacity={0.9} />
          </mesh>
        )}
      </Follow>
      {showLabels && (
        <Follow object={product.engine} offset={[CENTRE[0], 1.75, 0]} near={16} far={70} always={mine} onLevel={setLevel}>
          {level === 1 && (
            <Html center zIndexRange={[20, 0]}>
              <button
                onWheel={passWheel}
                className={`plabel compact ${state} ${dim ? 'dim' : ''}`}
                onClick={() => useUi.setState({ selectedOrder: unit.orderNo })}
                title={`${unit.esn} · ${unit.orderNo}: select this production order`}
              >
                <span className="plabel-esn">{unit.esn.replace(/^DEMO-ESN-/, '')}</span>
                <span className="plabel-op">{op ? op.op : 'IN'}</span>
              </button>
            </Html>
          )}
          {level === 2 && (
            <Html center zIndexRange={[20, 0]}>
              <button
                onWheel={passWheel}
                className={`plabel ${state} ${mine ? 'mine' : ''} ${dim ? 'dim' : ''}`}
                onClick={() => useUi.setState({ selectedOrder: mine ? null : unit.orderNo })}
                title="Select this production order"
              >
                <span className="plabel-esn">{unit.esn}</span>
                <span className="plabel-order">{unit.orderNo}</span>
                <span className="plabel-op">{op ? `${op.op} · ${op.title}` : 'Incoming buffer'}</span>
                <span className="plabel-bar"><i style={{ width: `${Math.round(unit.progress * 100)}%` }} /></span>
                <span className="plabel-meta">{unit.buildState} · on {unit.carrier?.replace(/^(b-)?agv-/, 'AGV ')}</span>
              </button>
            </Html>
          )}
        </Follow>
      )}
    </>
  );
}

export function ProductLabels({ factory }) {
  return factory.products.map((p) => <ProductLabel key={p.agvId} product={p} />);
}
