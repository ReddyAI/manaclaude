import { arcPath, extent, linePath, slotAt, toPoints } from '../paths';

describe('chart paths', () => {
  it('computes an extent and pads flat series', () => {
    expect(extent([[1, 5, 3]])).toEqual({ min: 1, max: 5 });
    expect(extent([[2, 2]])).toEqual({ min: 1.8, max: 2.2 });
    expect(extent([[]])).toEqual({ min: 0, max: 1 });
  });

  it('maps values into the box with y growing downward', () => {
    const pts = toPoints([0, 10], 100, 50, { min: 0, max: 10 });
    expect(pts).toEqual([
      { x: 0, y: 50 },
      { x: 100, y: 0 },
    ]);
  });

  it('stops a partial series part-way across when slots are larger', () => {
    const pts = toPoints([0, 1, 2], 100, 10, { min: 0, max: 2 }, 5);
    expect(pts[2]?.x).toBe(50);
  });

  it('draws a path through every point', () => {
    const pts = toPoints([1, 3, 2, 4], 300, 100, extent([[1, 3, 2, 4]]));
    const d = linePath(pts);
    expect(d.startsWith('M0,')).toBe(true);
    expect(d.match(/C/g)).toHaveLength(3);
  });

  it('finds the point nearest a finger, held to the ends of the line', () => {
    expect(slotAt(140, 0, 100, 4)).toBe(1);
    expect(slotAt(290, 0, 100, 4)).toBe(3);
    expect(slotAt(-40, 10, 100, 4)).toBe(0);
    expect(slotAt(900, 10, 100, 4)).toBe(3);
    expect(slotAt(50, 10, 0, 1)).toBe(0);
    expect(slotAt(50, 10, 100, 0)).toBe(-1);
  });

  it('starts at zero when asked, whatever the values', () => {
    expect(extent([[40, 90]], true)).toEqual({ min: 0, max: 90 });
    expect(extent([[-20, 90]], true)).toEqual({ min: -20, max: 90 });
  });

  it('draws donut arcs', () => {
    expect(arcPath(50, 50, 40, 0, Math.PI)).toMatch(/^M50,10 A40,40 0 0 1 /);
    expect(arcPath(50, 50, 40, 0, Math.PI * 1.5)).toContain(' 0 1 1 ');
  });
});
