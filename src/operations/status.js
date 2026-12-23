// The status colours and names of a work centre (plan run states), shared by the 3D view and the screens.
// Colours from the status palette of the chart guidelines; never colour alone: each state has an icon and a label.
export const STATUS = {
  running: { color: '#0aac23', icon: '▶', label: 'Running' },
  waiting: { color: '#fbb315', icon: '⏸', label: 'Waiting' },
  'planned-stop': { color: '#338ced', icon: '◆', label: 'Planned stop' },
  'unplanned-stop': { color: '#dc3c3d', icon: '✕', label: 'Breakdown' },
  'off-shift': { color: '#7b8494', icon: '–', label: 'Off shift' },
};

/** Plan time as "Tue 09:15". */
export const planTime = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '');
/** Clock time as "09:15". */
export const hhmm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

/** One line about a work centre's state: "Breakdown: Machine breakdown, until 10:40". */
export function statusText(s, nameOf = (id) => id) {
  const label = STATUS[s.state]?.label ?? s.state;
  if (s.state === 'running' || s.state === 'off-shift') return label;
  if (s.state === 'waiting') return `Waiting: ${s.reason ?? 'stop'} at ${s.at ? nameOf(s.at) : 'the line'}, until ${hhmm(s.until)}`;
  return `${label}: ${s.reason ?? ''}, until ${hhmm(s.until)}`;
}
