import { useMemo, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { formatMoney, type CurrencyCode } from '@manaclaude/shared';
import { Text } from '../../design/components/Text';
import type { AppTheme } from '../../design/themes';
import type { FlowData, FlowItem } from './cashFlow';
import { layoutSankey } from './sankey';

function itemColor(theme: AppTheme, color: FlowItem['color']): string {
  switch (color) {
    case 'other':
      return theme.colors.chartComparison;
    case 'saved':
      return theme.colors.income;
    case 'overspent':
      return theme.colors.spending;
    default:
      return theme.colors.category[color];
  }
}

/**
 * The flow chart: where the period's money came from (left), the total in the
 * middle, and where it went (right). Sized to its container, so it fits a
 * phone and fills a wide web card. Labels sit outside the boxes; boxes in a
 * column are at least one label apart, so labels never overlap.
 */
export function CashFlowChart({
  flow,
  currency,
  middleLabel,
  testID,
}: {
  flow: FlowData;
  currency: CurrencyCode;
  middleLabel: string;
  testID?: string;
}) {
  const { theme } = useUnistyles();
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width));

  const labelH = theme.type.caption.lineHeight * 2;
  const gap = labelH + theme.space.xxs;
  const boxW = theme.space.sm;
  const labelW = Math.round(Math.min(theme.size.chartHeight * 0.8, width * 0.3));
  const rows = Math.max(flow.sources.length, flow.uses.length, 1);
  const flowH = Math.max(
    theme.size.chartHeight * 1.2,
    (rows - 1) * gap + theme.size.chartHeight * 0.6,
  );
  const top = labelH + theme.space.xs;
  const height = top + flowH;
  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });

  const layout = useMemo(
    () =>
      width > 0
        ? layoutSankey(flow.sources, flow.uses, {
            x0: labelW,
            x1: width - labelW,
            y0: top,
            span: flowH,
            boxWidth: boxW,
            spacing: gap,
          })
        : null,
    [flow, width, labelW, top, flowH, boxW, gap],
  );

  const byKey = new Map([...flow.sources, ...flow.uses].map((i) => [i.key, i]));
  const opacity = theme.scheme === 'dark' ? 0.42 : 0.3;
  const summary = [
    `${middleLabel} ${money(flow.total)}.`,
    ...flow.sources.map((s) => `${s.label} ${money(s.value)} in.`),
    ...flow.uses.map((u) => `${u.label} ${money(u.value)} out.`),
  ].join(' ');

  return (
    <View
      onLayout={onLayout}
      style={styles.wrap(height)}
      accessibilityRole="image"
      accessibilityLabel={`Cash flow chart. ${summary}`}
      testID={testID}
    >
      {layout ? (
        <>
          <Svg width={width} height={height}>
            {layout.bands.map((b) => {
              const item = byKey.get(b.itemKey);
              return (
                <Path
                  key={b.key}
                  d={b.path}
                  fill={itemColor(theme, item?.color ?? 'other')}
                  fillOpacity={opacity}
                  testID={testID ? `${testID}-${b.key}` : undefined}
                />
              );
            })}
            {[...layout.sources, ...layout.uses].map((box) => (
              <Rect
                key={box.key}
                x={box.x}
                y={box.y}
                width={box.width}
                height={Math.max(1, box.height)}
                rx={Math.min(theme.radius.sm / 2, box.width / 2)}
                fill={itemColor(theme, byKey.get(box.key)?.color ?? 'other')}
              />
            ))}
            <Rect
              x={layout.middle.x}
              y={layout.middle.y}
              width={layout.middle.width}
              height={Math.max(1, layout.middle.height)}
              rx={Math.min(theme.radius.sm / 2, layout.middle.width / 2)}
              fill={theme.colors.accent}
            />
          </Svg>
          <View
            style={styles.middleLabel(layout.middle.x + boxW / 2, labelW * 2)}
            pointerEvents="none"
          >
            <Text variant="caption" tone="muted" align="center" numberOfLines={1}>
              {`${middleLabel} ${money(flow.total)}`}
            </Text>
          </View>
          {layout.sources.map((box) => {
            const item = byKey.get(box.key);
            return (
              <View
                key={box.key}
                style={styles.label(
                  0,
                  box.y + box.height / 2 - labelH / 2,
                  labelW - theme.space.xs,
                  labelH,
                  'flex-end',
                )}
                pointerEvents="none"
              >
                <Text variant="caption" align="right" numberOfLines={1}>
                  {item?.label ?? ''}
                </Text>
                <Text variant="caption" tone="muted" numeric align="right" numberOfLines={1}>
                  {money(box.value)}
                </Text>
              </View>
            );
          })}
          {layout.uses.map((box) => {
            const item = byKey.get(box.key);
            return (
              <View
                key={box.key}
                style={styles.label(
                  width - labelW + theme.space.xs,
                  box.y + box.height / 2 - labelH / 2,
                  labelW - theme.space.xs,
                  labelH,
                  'flex-start',
                )}
                pointerEvents="none"
              >
                <Text variant="caption" numberOfLines={1}>
                  {item?.label ?? ''}
                </Text>
                <Text
                  variant="caption"
                  tone={item?.color === 'saved' ? 'income' : 'muted'}
                  numeric
                  numberOfLines={1}
                >
                  {money(box.value)}
                </Text>
              </View>
            );
          })}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create(() => ({
  wrap: (height: number) => ({ height, width: '100%' }),
  label: (
    left: number,
    top: number,
    width: number,
    height: number,
    align: 'flex-start' | 'flex-end',
  ) => ({
    position: 'absolute',
    left,
    top,
    width,
    height,
    justifyContent: 'center',
    alignItems: align,
  }),
  middleLabel: (center: number, width: number) => ({
    position: 'absolute',
    top: 0,
    left: center - width / 2,
    width,
    alignItems: 'center',
  }),
}));
