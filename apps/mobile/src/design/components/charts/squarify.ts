export interface Tile {
  /** Which of the values it stands for. */
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Fills a box with one tile per value, each as large as its part of the total
 * and as close to a square as it gets (Bruls, Huizing and van Wijk, 2000).
 * Tiles come in the order of the values, which should run from big to small.
 * A value of zero or less gets no tile.
 */
export function squarify(values: readonly number[], width: number, height: number): Tile[] {
  const parts = values.map((value, index) => ({ value, index })).filter((p) => p.value > 0);
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (total <= 0 || width <= 0 || height <= 0) return [];
  const areas = parts.map((p) => (p.value / total) * width * height);
  const tiles: Tile[] = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let at = 0;
  while (at < areas.length) {
    const side = Math.min(w, h);
    // Takes tiles into the row for as long as that makes its worst one squarer.
    let count = 1;
    let sum = areas[at]!;
    let worst = shape(areas[at]!, areas[at]!, sum, side);
    while (at + count < areas.length) {
      const next = areas[at + count]!;
      const tried = shape(areas[at]!, next, sum + next, side);
      if (tried > worst) break;
      worst = tried;
      sum += next;
      count += 1;
    }
    const deep = sum / side;
    let along = 0;
    for (let i = at; i < at + count; i += 1) {
      const long = areas[i]! / deep;
      const { index } = parts[i]!;
      if (w >= h) tiles.push({ index, x, y: y + along, width: deep, height: long });
      else tiles.push({ index, x: x + along, y, width: long, height: deep });
      along += long;
    }
    if (w >= h) {
      x += deep;
      w -= deep;
    } else {
      y += deep;
      h -= deep;
    }
    at += count;
  }
  return tiles;
}

/** How far from square the worst tile of a row is, with its biggest and smallest area. 1 is square. */
function shape(biggest: number, smallest: number, sum: number, side: number): number {
  const deep = sum / side;
  return Math.max(biggest / (deep * deep), (deep * deep) / smallest);
}
