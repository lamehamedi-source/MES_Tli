// Production-order labels on the battery parts in work at the feeder line's work centres: each part (cell set, cell
// module, BMS board, battery pack) carries its own serial number and the bike and order it is built for.
import { Html } from '@react-three/drei';
import { useState } from 'react';
import { Follow } from './Follow.jsx';
import { useOrders, useUi } from '../state/store.js';
import { passWheel } from './passWheel.js';

// where a part's label sits in its bay (bay-local): above the assembly table; a second part beside the first
const PLACES = [[-0.3, 1.55, -0.2], [0.9, 1.9, -0.2]];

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

export function FeederPartLabels({ factory }) {
  const parts = useOrders((s) => s.parts);
  const show = useUi((s) => s.labels.orders);
  if (!show) return null;
  return Object.entries(factory.feederBays).flatMap(([stationId, bay]) => (parts[stationId] ?? []).map((part, i) => (
    <PartLabel key={`${stationId}-${i}`} bay={bay} offset={PLACES[i] ?? PLACES[0]} part={part} />
  )));
}
