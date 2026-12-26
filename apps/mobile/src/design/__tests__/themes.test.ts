import { LOOKS, PALETTES } from '@manaclaude/shared';
import { themeNameFor, themes } from '../themes';
import { LOOK_TOKENS } from '../tokens';

function shape(value: unknown): unknown {
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, shape(v)]),
    );
  }
  return typeof value;
}

describe('themes', () => {
  const names = Object.keys(themes) as (keyof typeof themes)[];

  it('has three looks, each light and dark, and Midnight in every colour', () => {
    const wanted = LOOKS.flatMap((look) =>
      (['light', 'dark'] as const).flatMap((scheme) =>
        look === 'midnight'
          ? PALETTES.map((p) => themeNameFor(look, scheme, p))
          : [themeNameFor(look, scheme, 'gold')],
      ),
    );
    expect(names.sort()).toEqual(wanted.sort());
    for (const n of names) expect(themes[n].name).toBe(n);
  });

  it('gives every theme the same token shape (Unistyles needs this)', () => {
    const reference = shape(themes['graphite-dark']);
    for (const n of names) expect(shape(themes[n])).toEqual(reference);
  });

  it('starts with greys that have no blue in them, and keeps the navy from the brief', () => {
    expect(themeNameFor('midnight', 'dark')).toBe('graphite-dark');
    const { canvas, surface } = themes['graphite-dark'].colors;
    for (const c of [canvas, surface]) {
      const [r, , b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
      expect(b! - r!).toBeLessThanOrEqual(3);
    }
    expect(themes['navy-dark'].colors.canvas).toBe('#000814');
    expect(themes['navy-dark'].colors.text).toBe('rgba(255,255,255,0.90)');
  });

  it('makes Compact denser than Midnight', () => {
    const c = LOOK_TOKENS.compact;
    const m = LOOK_TOKENS.midnight;
    expect(c.size.rowHeight).toBeLessThan(m.size.rowHeight);
    expect(c.type.body.fontSize).toBeLessThan(m.type.body.fontSize);
    expect(c.space.lg).toBeLessThan(m.space.lg);
    expect(c.layout.light.denseTables).toBe(true);
  });

  it('uses Inter for every text style', () => {
    for (const n of names) {
      for (const style of Object.values(themes[n].type))
        expect(style.fontFamily).toMatch(/^Inter_/);
    }
  });

  it('turns category colours into translucent tints', () => {
    expect(themes['warm-light'].colors.categoryMuted.c1).toMatch(/^rgba\(\d+,\d+,\d+,0\.12\)$/);
  });
});
