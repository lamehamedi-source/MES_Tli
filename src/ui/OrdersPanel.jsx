// Production orders: list with status and progress, and the selected order's details: its bikes, operations, battery
// parts and events. Selecting an order flies the camera to one of its bikes.
import { useMemo, useState } from 'react';
import * as THREE from 'three';
import { useLive, useOrders, useUi } from '../state/store.js';
import { feederPartsFor } from '../state/mockMes.js';

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function flyToOrder(factory, order, units) {
  const us = order.esns.map((e) => units[e]).filter(Boolean);
  const inWork = us.find((u) => u.status === 'in work') ?? us.find((u) => u.status !== 'complete');
  if (!inWork) return;
  const p = factory.products.find((x) => x.state()?.esn === inWork.esn);
  if (!p) return;
  const v = p.object.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(2, 0, 0));
  factory.actions.flyToPoint(v);
}

function OrderDetail({ order }) {
  const units = useOrders((s) => s.units);
  const events = useOrders((s) => s.events);
  const lineTime = useLive((s) => s.lineTime);
  const line = useOrders((s) => s.lines[order.lineId]);
  const OPERATIONS = line?.operations ?? [];
  const mine = order.serials.map((s, k) => units[order.esns[k]] ?? { serial: s, esn: order.esns[k], status: 'planned', completed: 0 });
  const myEvents = events.filter((e) => e.orderNo === order.orderNo).slice(-10).reverse();
  return (
    <div className="odetail">
      <div className="kvs">
        <span>Line</span><b>{order.lineName}</b>
        <span>Product</span><b>{order.product}</b>
        <span>Material</span><b>{order.material}</b>
        <span>Quantity</span><b>{order.quantity} {line?.unitName ?? 'unit'}s</b>
        <span>Due</span><b>{order.due}</b>
      </div>
      <h4>{line?.unitName === 'bike' ? 'Bikes' : 'Units'}</h4>
      <table className="units">
        <thead><tr><th>Frame number</th><th>Now</th><th>Status</th></tr></thead>
        <tbody>
          {mine.map((u) => (
            <tr key={u.serial}>
              <td>{u.esn}</td>
              <td>{u.status === 'complete' ? (line?.exitName ?? 'Outgoing') : u.status === 'planned' ? '—' : u.slot >= 0 ? `${OPERATIONS[u.slot].op} ${OPERATIONS[u.slot].title}` : 'Incoming buffer'}</td>
              <td><span className={`chip ${u.status.replace(' ', '-')}`}>{u.status}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4>Operations</h4>
      <div className="ops">
        {OPERATIONS.map((op, i) => {
          const done = mine.filter((u) => u.completed > i).length;
          const here = mine.filter((u) => u.status === 'in work' && u.slot === i && u.completed <= i).length;
          return (
            <div key={op.op} className="op" title={`${op.op} ${op.title}: ${done} done, ${here} in work`}>
              <span className="op-no">{op.op}</span>
              <span className="op-title">{op.title}</span>
              <span className="op-cells">
                {mine.map((u, k) => <i key={k} className={u.completed > i ? 'done' : u.slot === i && u.status === 'in work' ? 'work' : ''} />)}
              </span>
            </div>
          );
        })}
      </div>
      {line?.feederOps.length > 0 && <h4>Battery parts</h4>}
      <div className="ops">
        {feederPartsFor(line, mine[0]).map((row, r) => (
          <div key={row.name} className="op" title={`${row.op} ${row.title}`}>
            <span className="op-no">{row.op}</span>
            <span className="op-title">{row.name}</span>
            <span className="op-cells">
              {mine.map((u, k) => {
                const p = feederPartsFor(line, u.status === 'planned' ? null : u)[r];
                return <i key={k} title={`${p.serial ?? '—'}: ${p.status}`} className={p.status === 'done' ? 'done' : p.status === 'in work' ? 'work' : ''} />;
              })}
            </span>
          </div>
        ))}
      </div>
      <h4>Events</h4>
      <ul className="events">
        {myEvents.length === 0 && <li className="muted">No events yet.</li>}
        {myEvents.map((e, i) => <li key={i}><span className="muted">{clock(e.t)}</span> {e.text}</li>)}
      </ul>
      <p className="muted small">Sample data from the simulated line · line time {clock(lineTime)}</p>
    </div>
  );
}

export function OrdersPanel() {
  const factory = useUi((s) => s.factory);
  const selected = useUi((s) => s.selectedOrder);
  const orders = useOrders((s) => s.orders);
  const units = useOrders((s) => s.units);
  const filter = useUi((s) => s.ordersFilter);
  const setFilter = (v) => useUi.setState({ ordersFilter: v });
  const [query, setQuery] = useState('');
  const collapsed = useUi((s) => s.panels.orders);
  const setCollapsed = (v) => useUi.setState((s) => ({ panels: { ...s.panels, orders: v } }));
  const list = useMemo(() => Object.values(orders)
    .filter((o) => (filter === 'all' ? true : filter === 'active' ? o.status !== 'complete' : o.status === 'complete'))
    .filter((o) => !query || o.orderNo.toLowerCase().includes(query.toLowerCase()) || o.serials.some((s) => String(s).includes(query)))
    .sort((a, b) => b.orderNo.localeCompare(a.orderNo))
    .slice(0, 12), [orders, filter, query]);
  const current = selected ? orders[selected] : null;

  return (
    <aside className={`panel left ${collapsed ? 'collapsed' : ''}`}>
      <button className="panel-title" onClick={() => setCollapsed(!collapsed)}>Production orders {collapsed ? '▸' : '▾'}</button>
      {!collapsed && (
        <div className="panel-body">
          <div className="row filters">
            <input type="search" placeholder="Order or serial" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="active">Active</option>
              <option value="complete">Complete</option>
              <option value="all">All</option>
            </select>
          </div>
          <ul className="orders">
            {list.length === 0 && <li className="muted">No orders yet: the line is starting.</li>}
            {list.map((o) => (
              <li key={o.orderNo}>
                <button className={`order ${selected === o.orderNo ? 'sel' : ''}`} onClick={() => {
                  const next = selected === o.orderNo ? null : o.orderNo;
                  useUi.setState({ selectedOrder: next });
                  if (next && factory) flyToOrder(factory, o, units);
                }}>
                  <span className="o-no">{o.orderNo}</span>
                  <span className={`chip ${o.status.replace(' ', '-')}`}>{o.status}</span>
                  <span className="o-bar"><i style={{ width: `${Math.round(o.progress * 100)}%` }} /></span>
                  <span className="o-meta">{o.product} · {o.unitsDone}/{o.quantity} done · {Math.round(o.progress * 100)} %</span>
                </button>
              </li>
            ))}
          </ul>
          {current && <OrderDetail order={current} />}
          <p className="muted small">Sample orders (mock MES) of the lines shown: each line file sets its numbering and bikes per order (one model per order); the operations are the product's routing, one per work centre.</p>
        </div>
      )}
    </aside>
  );
}
