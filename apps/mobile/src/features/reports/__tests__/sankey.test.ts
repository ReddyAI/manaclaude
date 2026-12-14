import { bandPath, layoutSankey } from '../sankey';

const options = { x0: 100, x1: 500, y0: 20, span: 300, boxWidth: 10, spacing: 20 };

describe('layoutSankey', () => {
  const layout = layoutSankey(
    [
      { key: 'pay', value: 800 },
      { key: 'interest', value: 200 },
    ],
    [
      { key: 'rent', value: 500 },
      { key: 'food', value: 300 },
      { key: 'saved', value: 200 },
    ],
    options,
  );

  it('uses one scale so heights are proportional and columns line up', () => {
    // The use column has three boxes and two gaps: (300 - 40) / 1000.
    expect(layout.scale).toBeCloseTo(0.26);
    expect(layout.uses.map((b) => b.height)).toEqual([130, 78, 52]);
    expect(layout.sources.map((b) => b.height)).toEqual([208, 52]);
    expect(layout.middle.height).toBeCloseTo(260);
  });

  it('places columns at the edges and the middle box in the centre', () => {
    expect(layout.sources.every((b) => b.x === 100)).toBe(true);
    expect(layout.uses.every((b) => b.x === 490)).toBe(true);
    expect(layout.middle.x).toBe(295);
  });

  it('stacks boxes a gap apart, centred, inside the chart', () => {
    const [a, b, c] = layout.uses;
    expect(a?.y).toBeCloseTo(20);
    expect(b!.y - (a!.y + a!.height)).toBeCloseTo(20);
    expect(c!.y + c!.height).toBeCloseTo(320);
    const [s1, s2] = layout.sources;
    // 260 + 20 = 280 of 300 used, so 10 above and below.
    expect(s1?.y).toBeCloseTo(30);
    expect(s2!.y + s2!.height).toBeCloseTo(310);
    expect(layout.middle.y).toBeCloseTo(40);
  });

  it('draws one band per box, as thick as the box, in order so none cross', () => {
    expect(layout.bands.map((b) => b.itemKey)).toEqual([
      'pay',
      'interest',
      'rent',
      'food',
      'saved',
    ]);
    expect(layout.bands.map((b) => b.thickness)).toEqual([208, 52, 130, 78, 52]);
    // The pay band ends at the top of the middle box; interest starts below it.
    expect(layout.bands[0]?.path.startsWith('M110,30 C')).toBe(true);
    expect(layout.bands[0]?.path).toContain(' 295,40 ');
    expect(layout.bands[1]?.path).toContain(' 295,248 ');
    // Out of the middle box's right edge into each use box.
    expect(layout.bands[2]?.path.startsWith('M305,40 C')).toBe(true);
    expect(layout.bands[2]?.path).toContain(' 490,20 ');
  });

  it('copes with nothing to show', () => {
    const empty = layoutSankey([], [], options);
    expect(empty.scale).toBe(0);
    expect(empty.bands).toEqual([]);
    expect(empty.middle.height).toBe(0);
  });

  it('leaves zero values without a band', () => {
    const l = layoutSankey([{ key: 'a', value: 100 }], [{ key: 'b', value: 0 }], options);
    expect(l.bands.map((b) => b.itemKey)).toEqual(['a']);
  });
});

describe('bandPath', () => {
  it('is a closed band of cubic Béziers', () => {
    expect(bandPath(0, 0, 100, 50, 10)).toBe('M0,0 C50,0 50,50 100,50 L100,60 C50,60 50,10 0,10 Z');
  });
});
