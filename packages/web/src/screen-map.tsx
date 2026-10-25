// The map of a feature's screens: how one leads to another, from ux-flows.md's screen inventory. Columns follow the way
// in, from the screens nothing leads to; a way back goes under the boxes. A screen opens its snapshots below.

import type { FeatureDesign } from "./api.ts";

const W = 172, H = 50, GX = 70, GY = 22, PAD = 12;

export function ScreenMap({ map, shots, onPick }: { map: NonNullable<FeatureDesign["map"]>; shots: Record<string, number>; onPick?: (id: string) => void }) {
  if (map.nodes.length < 2) return null;
  // Columns: the longest way in from a screen nothing leads to; a loop does not count twice.
  const col = new Map<string, number>();
  const into = (id: string) => map.edges.filter((e) => e.to === id).map((e) => e.from);
  const roots = map.nodes.filter((n) => !into(n.id).length).map((n) => n.id);
  const queue = (roots.length ? roots : [map.nodes[0]!.id]).map((id) => [id, 0] as [string, number]);
  while (queue.length) {
    const [id, d] = queue.shift()!;
    if ((col.get(id) ?? -1) >= d || d > map.nodes.length) continue;
    col.set(id, d);
    for (const e of map.edges) if (e.from === id) queue.push([e.to, d + 1]);
  }
  for (const n of map.nodes) if (!col.has(n.id)) col.set(n.id, 0);
  const columns = [...new Set([...col.values()])].sort((a, b) => a - b);
  const place = new Map<string, { x: number; y: number }>();
  for (const c of columns) map.nodes.filter((n) => col.get(n.id) === c).forEach((n, i) => place.set(n.id, { x: PAD + columns.indexOf(c) * (W + GX), y: PAD + i * (H + GY) }));
  const width = PAD * 2 + columns.length * W + (columns.length - 1) * GX;
  const height = PAD * 2 + Math.max(...[...place.values()].map((p) => p.y)) + H + 24;
  const name = (id: string) => map.nodes.find((n) => n.id === id)?.name ?? id;
  return (
    <div class="screenmap" id="screen-map">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={`How the ${map.nodes.length} screens lead to one another`}>
        <defs>
          <marker id="sm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" class="sm-head" />
          </marker>
        </defs>
        {map.edges.map((e, i) => {
          const a = place.get(e.from)!, b = place.get(e.to)!;
          // Forward: right side to left side. Back or across: under the boxes.
          const forward = b.x > a.x;
          const d = forward
            ? `M${a.x + W},${a.y + H / 2} C${a.x + W + GX / 2},${a.y + H / 2} ${b.x - GX / 2},${b.y + H / 2} ${b.x},${b.y + H / 2}`
            : `M${a.x + W / 2},${a.y + H} C${a.x + W / 2},${Math.max(a.y, b.y) + H + 30} ${b.x + W / 2},${Math.max(a.y, b.y) + H + 30} ${b.x + W / 2 + 6},${b.y + H}`;
          return (
            <path key={i} d={d} class={`sm-edge${forward ? "" : " back"}`} marker-end="url(#sm-arrow)">
              <title>{`${e.from} → ${e.to}${e.label ? `: ${e.label}` : ""}`}</title>
            </path>
          );
        })}
        {map.nodes.map((n) => {
          const p = place.get(n.id)!;
          const count = shots[n.id] ?? 0;
          return (
            <g key={n.id} class={`sm-node${count ? "" : " none"}`} transform={`translate(${p.x},${p.y})`} onClick={() => onPick?.(n.id)} role="button" tabIndex={0} onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && onPick?.(n.id)} data-map-screen={n.id}>
              <title>{`${n.id} — ${name(n.id)}${count ? `: ${count} state${count === 1 ? "" : "s"}` : ": no snapshot"}`}</title>
              <rect width={W} height={H} rx="8" />
              <text x="10" y="19" class="sm-id">
                {n.id}
                {count ? <tspan class="sm-count" dx="6">{`${count} state${count === 1 ? "" : "s"}`}</tspan> : null}
              </text>
              <text x="10" y="37" class="sm-name">
                {n.name.length > 24 ? `${n.name.slice(0, 23)}…` : n.name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
