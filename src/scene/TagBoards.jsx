// Live tag boards in the scene, defined in src/data/bindings.json: each lists tags with their value, unit, quality
// and source, anchored to a station or a world position. Station boards highlight when they hold an engine of the
// selected production order.
import { Html } from '@react-three/drei';
import { useMemo, useState } from 'react';
import bindings from '../data/bindings.json';
import { Follow } from './Follow.jsx';
import { useTags, useUi } from '../state/store.js';
import { formatTag } from '../state/tags.js';

function Row({ id, def }) {
  const t = useTags((s) => s.tags[id]);
  return (
    <div className="tb-row">
      <span className="tb-label">{def.label}</span>
      <span className="tb-value">{formatTag(def, t)}</span>
      <span className={`tb-q ${t?.quality ?? 'bad'}`} title={t ? `${t.quality} · ${t.source}` : 'no value'} />
    </div>
  );
}

function Board({ board, point, title }) {
  const [level, setLevel] = useState(2);
  const showBoards = useUi((s) => s.labels.tags);
  const selectedOrder = useUi((s) => s.selectedOrder);
  const orderHere = useTags((s) => (board.station || board.nacelle ? s.tags[`${board.id}.order`]?.value : null));
  const live = useTags((s) => (board.tags ?? []).some((id) => s.tags[id]?.source === 'mqtt'));
  const rows = board.station
    ? bindings.stationTags.map((st) => [`${board.id}.${st.suffix}`, st])
    : board.nacelle
    ? [...bindings.nacelleTags.map((st) => [`${board.id}.${st.suffix}`, st]), ...(board.extraTags ?? []).map((id) => [id, bindings.tags[id] ?? { label: id }])]
    : board.tags.map((id) => [id, board.defs?.[id] ?? bindings.tags[id] ?? { label: id }]);
  const mine = selectedOrder && orderHere === selectedOrder;
  if (!showBoards) return null;
  return (
    <Follow point={point} near={14} far={70} always={mine} onLevel={setLevel}>
      {level === 1 && (
        <Html center zIndexRange={[19, 0]} wrapperClass="pass-through">
          <div className={`tboard compact ${mine ? 'mine' : ''}`}>
            <div className="tb-head"><span>{title.split(' · ')[0]}</span></div>
            <Row id={rows[0][0]} def={rows[0][1]} />
          </div>
        </Html>
      )}
      {level === 2 && (
        <Html center zIndexRange={[19, 0]} wrapperClass="pass-through">
          <div className={`tboard ${mine ? 'mine' : ''}`}>
            <div className="tb-head">
              <span>{title}</span>
              <span className={`tb-src ${live ? 'live' : ''}`}>{live ? 'LIVE' : 'SIM'}</span>
            </div>
            {rows.map(([id, def]) => <Row key={id} id={id} def={def} />)}
          </div>
        </Html>
      )}
    </Follow>
  );
}

export function TagBoards({ factory }) {
  const boards = useMemo(() => {
    const centres = Object.fromEntries(factory.stations.map((s) => [s.id, s]));
    const list = [];
    // the boards of bindings.json whose work centre is shown
    for (const b of bindings.boards) {
      const a = b.anchor;
      const st = a.station ? centres[a.station] : null;
      if (a.station && !st) continue;
      const point = st ? [st.center.x + a.offset[0], st.center.y + a.offset[1], st.center.z + a.offset[2]] : a.world;
      const name = st ? st.id.replace('station-', 'Station ').replace(/^nacelle-(\d)$/, 'Nacelle N$1') : b.id;
      list.push({ board: b, point, title: b.title ?? (st ? `${name} · ${st.title}` : b.id) });
    }
    // each pulse line shown: its line board, and a station board for each work centre without one
    const have = new Set(list.map((b) => b.board.id));
    for (const doc of factory.lines.filter((d) => d.type === 'pulse')) {
      if (doc.board) {
        const p = doc.tagPrefix;
        list.push({ board: { id: `${doc.id}:line`, tags: [`${p}.pulse`, `${p}.wip`], defs: { [`${p}.pulse`]: bindings.tags['line.pulse'], [`${p}.wip`]: bindings.tags['line.wip'] } }, point: doc.board.anchor, title: doc.board.title });
      }
      for (const id of doc.workCenters) {
        if (have.has(id) || !centres[id]) continue;
        const st = centres[id];
        list.push({ board: { id, station: true }, point: [st.center.x - 1.7, 2.9 + st.center.y, st.center.z], title: st.title });
      }
    }
    return list;
  }, [factory]);
  return boards.map((b) => <Board key={b.board.id} {...b} />);
}
