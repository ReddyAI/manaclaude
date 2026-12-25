import { squarify } from '../squarify';

const area = (t: { width: number; height: number }) => t.width * t.height;

describe('squarify', () => {
  it('gives every value a tile as large as its part of the total', () => {
    const values = [6, 6, 4, 3, 2, 2, 1];
    const tiles = squarify(values, 600, 400);
    expect(tiles.map((t) => t.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const t of tiles) expect(area(t)).toBeCloseTo((values[t.index]! / 24) * 240_000, 4);
  });

  it('fills the box without gaps, overlaps or anything outside it', () => {
    for (const [w, h] of [
      [343, 180],
      [180, 343],
      [900, 60],
    ] as const) {
      const tiles = squarify([1400, 620, 410, 300, 88, 41, 12, 3], w, h);
      expect(tiles.reduce((s, t) => s + area(t), 0)).toBeCloseTo(w * h, 3);
      for (const t of tiles) {
        expect(t.x).toBeGreaterThanOrEqual(-1e-6);
        expect(t.y).toBeGreaterThanOrEqual(-1e-6);
        expect(t.x + t.width).toBeLessThanOrEqual(w + 1e-6);
        expect(t.y + t.height).toBeLessThanOrEqual(h + 1e-6);
      }
      for (const [i, a] of tiles.entries())
        for (const b of tiles.slice(i + 1)) {
          const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          expect(Math.min(across, down)).toBeLessThan(1e-6);
        }
    }
  });

  it('keeps tiles close to square', () => {
    const tiles = squarify([6, 6, 4, 3, 2, 2, 1], 600, 400);
    for (const t of tiles)
      expect(Math.max(t.width / t.height, t.height / t.width)).toBeLessThanOrEqual(3);
  });

  it('leaves out what is zero or less, and says nothing for nothing', () => {
    expect(squarify([5, 0, -3, 5], 100, 100).map((t) => t.index)).toEqual([0, 3]);
    expect(squarify([], 100, 100)).toEqual([]);
    expect(squarify([0], 100, 100)).toEqual([]);
    expect(squarify([1], 0, 100)).toEqual([]);
  });
});
