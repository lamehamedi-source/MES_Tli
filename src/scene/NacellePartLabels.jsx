// Production-order labels on the nacelle parts in work at N1–N3: each part (inlet cowl, fan cowl halves, thrust
// reverser halves) carries its own serial number and the engine and order it is built for.
import { Html } from '@react-three/drei';
import { useState } from 'react';
import { Follow } from './Follow.jsx';
import { useOrders, useUi } from '../state/store.js';
import { passWheel } from './passWheel.js';

// where each part sits in its bay (bay-local), and its label just above it
const PLACES = {
  'nacelle-1': [[0, 0.55, 0]],               // inlet cowl on its turntable
  // left- and right-hand halves on their fixtures (LH at +Z, RH at -Z); labels spread apart so they don't overlap
  'nacelle-2': [[-0.9, 1.4, 0.8], [0.9, 2.2, -0.8]], // fan cowls
  'nacelle-3': [[-0.9, 1.4, 0.8], [0.9, 2.2, -0.8]], // thrust reverser halves
};

function PartLabel({ bay, offset, part }) {
  const [level, setLevel] = useState(2);
  const selectedOrder = useUi((s) => s.selectedOrder);
  const mine = selectedOrder === part.orderNo;
  const dim = selectedOrder && !mine;
  const state = part.status === 'done' ? 'done' : 'work';
  const short = part.id.replace('DEMO-', '');
  return (
    <Follow object={bay} offset={offset} near={14} far={60} always={mine} onLevel={setLevel}>
      {level === 1 && (
        <Html center zIndexRange={[20, 0]}>
          <button onWheel={passWheel} className={`plabel compact part ${state} ${dim ? 'dim' : ''}`} title={`${part.name} ${part.id} for ${part.esn} · ${part.orderNo}`}
            onClick={() => useUi.setState({ selectedOrder: part.orderNo })}>
            <span className="plabel-esn">{short}</span>
            <span className="plabel-op">{part.op}</span>
          </button>
        </Html>
      )}
      {level === 2 && (
        <Html center zIndexRange={[20, 0]}>
          <button onWheel={passWheel} className={`plabel part ${state} ${mine ? 'mine' : ''} ${dim ? 'dim' : ''}`} title="Select this production order"
            onClick={() => useUi.setState({ selectedOrder: mine ? null : part.orderNo })}>
            <span className="plabel-esn">{part.name} · {part.id}</span>
            <span className="plabel-order">{part.orderNo}</span>
            <span className="plabel-op">{part.op} · {part.opTitle}</span>
            <span className="plabel-bar"><i style={{ width: `${Math.round(part.progress * 100)}%` }} /></span>
            <span className="plabel-meta">for {part.esn} · {part.status}</span>
          </button>
        </Html>
      )}
    </Follow>
  );
}

export function NacellePartLabels({ factory }) {
  const parts = useOrders((s) => s.parts);
  const show = useUi((s) => s.labels.orders);
  if (!show) return null;
  return Object.entries(PLACES).flatMap(([stationId, places]) => {
    const bay = factory.nacelleBays[stationId];
    const list = bay ? parts[stationId] ?? [] : [];
    return list.map((part, i) => (
      <PartLabel key={`${stationId}-${i}`} bay={bay} offset={places[i] ?? places[0]} part={part} />
    ));
  });
}
