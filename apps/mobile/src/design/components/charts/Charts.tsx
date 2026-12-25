import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { haptic } from '../../haptics';
import { Text } from '../Text';
import { arcPath, areaPath, bandPath, extent, linePath, slotAt, toPoints } from './paths';
import { Press } from '../Press';

/**
 * Chart wrapper and charts. Colours, sizes and motion come from the theme;
 * callers pass data and a semantic colour role, never a colour value.
 */

export type ChartRole = 'income' | 'spending' | 'netWorth' | 'pending' | 'accent';

function useRoleColor(role: ChartRole): string {
  const { theme } = useUnistyles();
  return theme.colors[role];
}

function useWidth(): [number, (e: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(0);
  return [width, (e) => setWidth(Math.round(e.nativeEvent.layout.width))];
}

// ---------------------------------------------------------------------------
// Line / area chart with scrubbing
// ---------------------------------------------------------------------------

export interface LineChartProps {
  /** Main series. */
  values: readonly number[];
  /** Optional comparison series (last month), drawn dashed and muted. */
  compare?: readonly number[];
  /** A shaded range drawn behind the line, for example the 10th to 90th percentile. */
  band?: { low: readonly number[]; high: readonly number[] };
  /** Number of x slots; lets "this month so far" stop part-way across. */
  slots?: number;
  role?: ChartRole;
  height?: 'regular' | 'small';
  /**
   * 'zero' draws the scale from 0, for amounts that add up (spending in a
   * month); 'auto' fits the values, for a balance that moves around a level.
   */
  baseline?: 'auto' | 'zero';
  /** Called with the scrubbed index, or null when the finger lifts. */
  onScrub?: (index: number | null) => void;
  /** Fill under the line. */
  area?: boolean;
  /** Words under the chart, spread from its left edge to its right one. */
  labels?: readonly string[];
  accessibilityLabel: string;
  testID?: string;
}

interface ScrubGeometry {
  /** Distance between two points. */
  step: number;
  /** Where the first point sits. */
  left: number;
  ys: number[];
}

/**
 * A line that draws itself in once, and a cursor that follows the finger (or
 * the mouse). The cursor moves on the UI thread; React only hears about it
 * when it reaches another point, and only through `onScrub`.
 */
export function LineChart({
  values,
  compare,
  band,
  slots,
  role = 'netWorth',
  height = 'regular',
  baseline = 'auto',
  onScrub,
  area = true,
  labels,
  accessibilityLabel,
  testID,
}: LineChartProps) {
  const { theme } = useUnistyles();
  const color = useRoleColor(role);
  const [width, onLayout] = useWidth();
  const h = height === 'small' ? theme.size.chartHeightSmall : theme.size.chartHeight;
  const gradientId = `grad-${role}`;
  const pad = theme.space.sm;
  const inset = theme.space.xs;
  const total = Math.max(slots ?? values.length, compare?.length ?? 0, values.length);

  const geometry = useMemo(() => {
    if (width === 0) return null;
    const domain = extent(
      [values, ...(compare ? [compare] : []), ...(band ? [band.low, band.high] : [])],
      baseline === 'zero',
    );
    const inner = Math.max(1, width - inset * 2);
    // Inset from both edges, so the dot at the end of the line is never cut in half.
    const place = (v: readonly number[]) =>
      toPoints(v, inner, h, domain, total, pad, pad).map((p) => ({ x: p.x + inset, y: p.y }));
    const pts = place(values);
    const step = total > 1 ? inner / (total - 1) : 0;
    return {
      pts,
      line: linePath(pts),
      fill: areaPath(pts, h),
      cmpLine: compare ? linePath(place(compare)) : '',
      range: band ? bandPath(place(band.high), place(band.low)) : '',
      scrub: { step, left: pts[0]?.x ?? inset, ys: pts.map((p) => p.y) } satisfies ScrubGeometry,
    };
  }, [width, h, values, compare, band, total, pad, inset, baseline]);

  const geo = useSharedValue<ScrubGeometry>({ step: 0, left: 0, ys: [] });
  /** The point under the finger, or -1. */
  const active = useSharedValue(-1);
  useEffect(() => {
    if (geometry) geo.set(geometry.scrub);
  }, [geometry, geo]);

  // Draws the line in from the left the first time it has a width.
  const reduced = useReducedMotion();
  const drawn = useSharedValue(reduced ? 1 : 0);
  const measured = width > 0;
  useEffect(() => {
    if (measured) drawn.set(withTiming(1, { duration: reduced ? 0 : theme.motion.slow * 1.6 }));
  }, [measured, reduced, drawn, theme.motion.slow]);
  const reveal = useAnimatedStyle(() => ({ width: drawn.get() * width }));

  const report = (i: number) => {
    onScrub?.(i < 0 ? null : i);
    if (i >= 0) haptic('tick');
  };
  const move = (x: number) => {
    'worklet';
    const g = geo.get();
    const i = slotAt(x, g.left, g.step, g.ys.length);
    if (i < 0 || i === active.get()) return;
    active.set(i);
    scheduleOnRN(report, i);
  };
  const lift = () => {
    'worklet';
    if (active.get() < 0) return;
    active.set(-1);
    scheduleOnRN(report, -1);
  };
  const pan = usePanGesture({
    enabled: onScrub !== undefined,
    activeOffsetX: [-4, 4],
    failOffsetY: [-12, 12],
    onBegin: (e) => {
      'worklet';
      move(e.x);
    },
    onUpdate: (e) => {
      'worklet';
      move(e.x);
    },
    onFinalize: () => {
      'worklet';
      lift();
    },
  });

  const cursor = useAnimatedStyle(() => {
    const g = geo.get();
    const i = active.get();
    return {
      opacity: i < 0 ? 0 : 1,
      transform: [{ translateX: g.left + Math.max(0, i) * g.step }],
    };
  });
  const dot = useAnimatedStyle(() => {
    const g = geo.get();
    const i = active.get();
    return {
      opacity: i < 0 ? 0 : 1,
      transform: [
        { translateX: g.left + Math.max(0, i) * g.step },
        { translateY: g.ys[Math.max(0, i)] ?? 0 },
      ],
    };
  });

  const last = geometry?.pts[geometry.pts.length - 1];
  // With a mouse the chart answers to hovering, no press needed.
  const hover =
    Platform.OS === 'web' && onScrub
      ? {
          onMouseMove: (e: { nativeEvent: { clientX: number }; currentTarget: unknown }) => {
            const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
            move(e.nativeEvent.clientX - box.left);
          },
          onMouseLeave: () => lift(),
        }
      : null;

  return (
    <View>
      <GestureDetector gesture={pan}>
        <View
          onLayout={onLayout}
          style={styles.chart(h)}
          accessibilityRole="image"
          accessibilityLabel={accessibilityLabel}
          testID={testID}
          {...hover}
        >
          {geometry ? (
            <Animated.View style={[styles.reveal, reveal]}>
              <Svg width={width} height={h}>
                <Defs>
                  <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <Stop
                      offset="0"
                      stopColor={color}
                      stopOpacity={theme.scheme === 'dark' ? 0.28 : 0.16}
                    />
                    <Stop offset="1" stopColor={color} stopOpacity={0} />
                  </LinearGradient>
                </Defs>
                {geometry.cmpLine ? (
                  <Path
                    d={geometry.cmpLine}
                    stroke={theme.colors.chartComparison}
                    strokeWidth={2}
                    strokeDasharray="4 5"
                    fill="none"
                  />
                ) : null}
                {geometry.range ? (
                  <Path
                    d={geometry.range}
                    fill={color}
                    fillOpacity={theme.scheme === 'dark' ? 0.22 : 0.14}
                    testID={testID ? `${testID}-band` : undefined}
                  />
                ) : null}
                {area ? <Path d={geometry.fill} fill={`url(#${gradientId})`} /> : null}
                <Path
                  d={geometry.line}
                  stroke={color}
                  strokeWidth={2.5}
                  fill="none"
                  strokeLinecap="round"
                />
                {last ? <Circle cx={last.x} cy={last.y} r={4} fill={color} /> : null}
              </Svg>
            </Animated.View>
          ) : null}
          {geometry && onScrub ? (
            <>
              <Animated.View style={[styles.cursor, cursor]} pointerEvents="none">
                <View style={styles.cursorLine(h)} />
              </Animated.View>
              <Animated.View style={[styles.cursor, dot]} pointerEvents="none">
                <View style={styles.cursorDot(color)} />
              </Animated.View>
            </>
          ) : null}
        </View>
      </GestureDetector>
      {labels && labels.length > 0 ? (
        <View style={styles.axis}>
          {labels.map((l, i) => (
            <Text key={`${i}-${l}`} variant="caption" tone="faint" numeric>
              {l}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Sparkline (no interaction)
// ---------------------------------------------------------------------------

export function Sparkline({
  values,
  role = 'netWorth',
  accessibilityLabel,
}: {
  values: readonly number[];
  role?: ChartRole;
  accessibilityLabel: string;
}) {
  const { theme } = useUnistyles();
  const color = useRoleColor(role);
  const [width, onLayout] = useWidth();
  const h = theme.size.chartHeightSmall / 2;
  const d = useMemo(
    () =>
      width ? linePath(toPoints(values, width, h, extent([values]), values.length, 2, 2)) : '',
    [values, width, h],
  );
  return (
    <View
      onLayout={onLayout}
      style={styles.chart(h)}
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      {width ? (
        <Svg width={width} height={h}>
          <Path d={d} stroke={color} strokeWidth={1.75} fill="none" strokeLinecap="round" />
        </Svg>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Bar chart (income vs spending by month, spending by category)
// ---------------------------------------------------------------------------

export interface BarDatum {
  label: string;
  value: number;
  /** Second bar in the group (income next to spending). */
  value2?: number;
}

export interface BarChartProps {
  data: readonly BarDatum[];
  role?: ChartRole;
  role2?: ChartRole;
  /** Highlight one bar (the current month). */
  highlightIndex?: number;
  /** A dashed line across at this value: the usual amount, a limit. */
  level?: number;
  /** Makes each bar with its label a button, to open that month or week. */
  onSelect?: (index: number) => void;
  accessibilityLabel: string;
  testID?: string;
}

export function BarChart({
  data,
  role = 'spending',
  role2 = 'income',
  highlightIndex,
  level,
  onSelect,
  accessibilityLabel,
  testID,
}: BarChartProps) {
  const { theme } = useUnistyles();
  const c1 = useRoleColor(role);
  const c2 = useRoleColor(role2);
  const [width, onLayout] = useWidth();
  const h = theme.size.chartHeight * 0.7;
  const labelH = theme.type.micro.lineHeight + theme.space.xs;
  const max = Math.max(1, level ?? 0, ...data.map((d) => Math.max(d.value, d.value2 ?? 0)));
  const levelY = h - ((level ?? 0) / max) * (h - theme.space.xs);
  const groups = data.length;
  const groupW = groups ? width / groups : 0;
  const paired = data.some((d) => d.value2 !== undefined);
  const barW = Math.max(
    3,
    Math.min(theme.space.xl, (groupW - theme.space.sm) / (paired ? 2 : 1) - theme.space.xxs),
  );
  return (
    <View
      // Bars that are buttons speak for themselves; an image would hide them from a screen reader.
      accessibilityRole={onSelect ? undefined : 'image'}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      <View onLayout={onLayout} style={styles.chart(h)}>
        {width ? (
          <Svg width={width} height={h}>
            {data.map((d, i) => {
              const cx = i * groupW + groupW / 2;
              const dim = highlightIndex !== undefined && highlightIndex !== i;
              const bh1 = Math.max(2, (d.value / max) * (h - theme.space.xs));
              const bh2 =
                d.value2 !== undefined ? Math.max(2, (d.value2 / max) * (h - theme.space.xs)) : 0;
              const x1 = paired ? cx - barW - theme.space.xxs / 2 : cx - barW / 2;
              return (
                <G key={d.label}>
                  <Rect
                    x={x1}
                    y={h - bh1}
                    width={barW}
                    height={bh1}
                    rx={Math.min(theme.radius.sm, barW / 2)}
                    fill={c1}
                    opacity={dim ? 0.35 : 1}
                  />
                  {paired ? (
                    <Rect
                      x={cx + theme.space.xxs / 2}
                      y={h - bh2}
                      width={barW}
                      height={bh2}
                      rx={Math.min(theme.radius.sm, barW / 2)}
                      fill={c2}
                      opacity={dim ? 0.35 : 1}
                    />
                  ) : null}
                </G>
              );
            })}
            {level ? (
              <Path
                d={`M0,${levelY}H${width}`}
                stroke={theme.colors.chartComparison}
                strokeWidth={1.5}
                strokeDasharray="4 5"
                fill="none"
              />
            ) : null}
          </Svg>
        ) : null}
      </View>
      <View style={styles.barLabels(labelH)}>
        {data.map((d, i) => (
          <Text
            key={d.label}
            variant="micro"
            tone={highlightIndex === i ? 'default' : 'faint'}
            align="center"
            style={styles.barLabel}
            numberOfLines={1}
          >
            {d.label}
          </Text>
        ))}
      </View>
      {onSelect ? (
        <View style={styles.barTargets}>
          {data.map((d, i) => (
            <Press
              key={d.label}
              onPress={() => {
                haptic('selection');
                onSelect(i);
              }}
              accessibilityRole="button"
              accessibilityLabel={d.label}
              accessibilityState={{ selected: highlightIndex === i }}
              style={styles.barTarget}
              testID={testID ? `${testID}-${i}` : undefined}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Donut (allocation, spending by category)
// ---------------------------------------------------------------------------

export interface DonutSegment {
  key: string;
  value: number;
  /** A theme colour (theme.colors.category.c1 etc.). */
  color: string;
}

export function DonutChart({
  segments,
  size = 'regular',
  center,
  accessibilityLabel,
}: {
  segments: readonly DonutSegment[];
  size?: 'regular' | 'small';
  center?: ReactNode;
  accessibilityLabel: string;
}) {
  const { theme } = useUnistyles();
  const dim = size === 'small' ? theme.size.chartHeight * 0.6 : theme.size.chartHeight * 0.9;
  const stroke = size === 'small' ? theme.space.md : theme.space.lg;
  const r = dim / 2 - stroke / 2;
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
  const gap = segments.length > 1 ? 0.025 : 0;
  const arcs: { key: string; color: string; d: string }[] = [];
  let angle = 0;
  for (const s of segments) {
    const sweep = (Math.max(0, s.value) / total) * Math.PI * 2;
    const start = angle + gap / 2;
    const end = angle + sweep - gap / 2;
    angle += sweep;
    if (end > start)
      arcs.push({ key: s.key, color: s.color, d: arcPath(dim / 2, dim / 2, r, start, end) });
  }
  return (
    <View
      style={styles.donut(dim)}
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <Svg width={dim} height={dim}>
        <Circle
          cx={dim / 2}
          cy={dim / 2}
          r={r}
          stroke={theme.colors.track}
          strokeWidth={stroke}
          fill="none"
        />
        {arcs.map((a) => (
          <Path
            key={a.key}
            d={a.d}
            stroke={a.color}
            strokeWidth={stroke}
            strokeLinecap="butt"
            fill="none"
          />
        ))}
      </Svg>
      {center ? <View style={styles.donutCenter}>{center}</View> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Stacked bar (what a total is made of)
// ---------------------------------------------------------------------------

/** One thin bar split into coloured parts: assets by kind, bills paid and still due. */
export function StackedBar({
  segments,
  accessibilityLabel,
}: {
  segments: readonly DonutSegment[];
  accessibilityLabel: string;
}) {
  const shown = segments.filter((s) => s.value > 0);
  return (
    <View style={styles.stacked} accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      {shown.map((s) => (
        <View key={s.key} style={styles.stackedPart(s.value, s.color)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  chart: (height: number) => ({ height, width: '100%' }),
  reveal: { height: '100%', overflow: 'hidden' },
  cursor: { position: 'absolute', left: 0, top: 0 },
  cursorLine: (height: number) => ({
    width: theme.size.hairline,
    height,
    marginLeft: -theme.size.hairline / 2,
    backgroundColor: theme.colors.borderStrong,
  }),
  cursorDot: (color: string) => ({
    width: theme.space.md,
    height: theme.space.md,
    marginLeft: -theme.space.md / 2,
    marginTop: -theme.space.md / 2,
    borderRadius: theme.radius.pill,
    backgroundColor: color,
    borderWidth: theme.size.focusRing,
    borderColor: theme.colors.canvas,
  }),
  axis: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: theme.space.xs,
    paddingHorizontal: theme.space.xs,
  },
  stacked: {
    flexDirection: 'row',
    height: theme.size.progressHeight,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
    gap: theme.space.xxs,
    backgroundColor: theme.colors.track,
  },
  stackedPart: (weight: number, color: string) => ({
    flexGrow: weight,
    flexBasis: 0,
    // A part too small to draw to scale still shows.
    minWidth: theme.space.xs,
    backgroundColor: color,
  }),
  barLabels: (height: number) => ({ flexDirection: 'row', height, alignItems: 'flex-end' }),
  barLabel: { flex: 1 },
  barTargets: { ...StyleSheet.absoluteFillObject, flexDirection: 'row' },
  barTarget: { flex: 1 },
  donut: (dim: number) => ({
    width: dim,
    height: dim,
    alignItems: 'center',
    justifyContent: 'center',
  }),
  donutCenter: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space.xxs,
  },
}));
