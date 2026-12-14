/**
 * Layout for a three-column flow (Sankey) chart: sources on the left flow into
 * one middle box, which flows out to the uses on the right. Pure geometry, so
 * it is unit tested without rendering.
 *
 * - Every box's height is proportional to its value, with one scale for the
 *   whole chart, so a band is as thick at both ends.
 * - Boxes in a column are stacked top to bottom in the order given, `gap`
 *   apart, and the column is centred vertically.
 * - Bands leave and arrive in the same order, so they never cross.
 * - Each band is a closed path: a cubic Bézier along the top edge, a straight
 *   drop, and the mirrored curve back along the bottom edge.
 */

export interface SankeyItem {
  key: string;
  value: number;
}

export interface SankeyBox {
  key: string;
  column: 'source' | 'middle' | 'use';
  value: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SankeyBand {
  key: string;
  /** The source or use box this band belongs to (not the middle box). */
  itemKey: string;
  value: number;
  path: string;
  /** Band thickness. */
  thickness: number;
}

export interface SankeyLayout {
  sources: SankeyBox[];
  middle: SankeyBox;
  uses: SankeyBox[];
  bands: SankeyBand[];
  /** Pixels per unit of value. */
  scale: number;
}

export interface SankeyOptions {
  /** Left edge of the source boxes. */
  x0: number;
  /** Right edge of the use boxes. */
  x1: number;
  /** Top of the flow area. */
  y0: number;
  /** Height of the flow area. */
  span: number;
  boxWidth: number;
  /** Space between boxes in a column. */
  spacing: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** A band from (x0, y0) to (x1, y1), `t` thick, as an SVG path. */
export function bandPath(x0: number, y0: number, x1: number, y1: number, t: number): string {
  const mx = (x0 + x1) / 2;
  const [a, b, c, d, e] = [x0, y0, x1, y1, mx].map(round) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const tt = round(t);
  return (
    `M${a},${b} C${e},${b} ${e},${d} ${c},${d} ` +
    `L${c},${round(d + tt)} C${e},${round(d + tt)} ${e},${round(b + tt)} ${a},${round(b + tt)} Z`
  );
}

function stack(
  items: readonly SankeyItem[],
  column: SankeyBox['column'],
  x: number,
  scale: number,
  options: SankeyOptions,
): SankeyBox[] {
  const used =
    items.reduce((s, i) => s + Math.max(0, i.value) * scale, 0) +
    Math.max(0, items.length - 1) * options.spacing;
  let y = options.y0 + Math.max(0, (options.span - used) / 2);
  return items.map((i) => {
    const height = Math.max(0, i.value) * scale;
    const box = { key: i.key, column, value: i.value, x, y, width: options.boxWidth, height };
    y += height + options.spacing;
    return box;
  });
}

export function layoutSankey(
  sources: readonly SankeyItem[],
  uses: readonly SankeyItem[],
  options: SankeyOptions,
): SankeyLayout {
  const sum = (list: readonly SankeyItem[]) => list.reduce((s, i) => s + Math.max(0, i.value), 0);
  const total = Math.max(sum(sources), sum(uses));
  const room = (n: number) => options.span - Math.max(0, n - 1) * options.spacing;
  const scale =
    total > 0 ? Math.max(0, Math.min(room(sources.length), room(uses.length), room(1)) / total) : 0;

  const { x0: left, x1: right, boxWidth } = options;
  const midX = (left + right) / 2 - boxWidth / 2;
  const useX = right - boxWidth;
  const sourceBoxes = stack(sources, 'source', left, scale, options);
  const useBoxes = stack(uses, 'use', useX, scale, options);
  const [middle] = stack([{ key: 'middle', value: total }], 'middle', midX, scale, options);
  const mid = middle as SankeyBox;

  const bands: SankeyBand[] = [];
  const inTop = mid.y + Math.max(0, (mid.height - sum(sources) * scale) / 2);
  let inY = inTop;
  for (const b of sourceBoxes) {
    if (b.height <= 0) continue;
    bands.push({
      key: `band:${b.key}`,
      itemKey: b.key,
      value: b.value,
      thickness: b.height,
      path: bandPath(b.x + boxWidth, b.y, mid.x, inY, b.height),
    });
    inY += b.height;
  }
  let outY = mid.y + Math.max(0, (mid.height - sum(uses) * scale) / 2);
  for (const b of useBoxes) {
    if (b.height <= 0) continue;
    bands.push({
      key: `band:${b.key}`,
      itemKey: b.key,
      value: b.value,
      thickness: b.height,
      path: bandPath(mid.x + boxWidth, outY, b.x, b.y, b.height),
    });
    outY += b.height;
  }
  return { sources: sourceBoxes, middle: mid, uses: useBoxes, bands, scale };
}
