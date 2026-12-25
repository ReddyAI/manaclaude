import { useState } from 'react';
import { PixelRatio, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { StyleSheet } from 'react-native-unistyles';

/**
 * A barcode, QR code or another square code for a cashier's scanner. Scanners
 * need dark bars on a light ground, so the code is black on white in every
 * theme and look; that is why these two colours are not theme tokens. Pass the
 * modules the encoder made, quiet zone included for bars (a square code gets
 * its own here).
 */
const INK = '#000000';
const PAPER = '#FFFFFF';
const SQUARE_QUIET = 4;

export type CodeImageProps =
  | {
      kind: 'bars';
      /** Left to right, true for a bar. */
      modules: readonly boolean[];
      accessibilityLabel: string;
      testID?: string;
    }
  | {
      kind: 'matrix';
      /** Rows top to bottom, true for a dark module. */
      modules: readonly (readonly boolean[])[];
      accessibilityLabel: string;
      testID?: string;
    };

/** Runs of dark modules in one line, as [start, length]. */
export function darkRuns(line: readonly boolean[]): [number, number][] {
  const runs: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= line.length; i += 1) {
    const dark = i < line.length && line[i];
    if (dark && start < 0) start = i;
    else if (!dark && start >= 0) {
      runs.push([start, i - start]);
      start = -1;
    }
  }
  return runs;
}

/**
 * Every dark part as one path, so no hairline shows where two of them meet.
 * Rows that repeat (a PDF417 has each of its own three times) become one.
 */
export function darkPath(rows: readonly (readonly boolean[])[], margin = 0): string {
  let path = '';
  for (let y = 0; y < rows.length;) {
    const row = rows[y]!;
    let tall = 1;
    while (rows[y + tall]?.every((dark, x) => dark === row[x])) tall += 1;
    for (const [x, wide] of darkRuns(row))
      path += `M${x + margin} ${y + margin}h${wide}v${tall}h-${wide}z`;
    y += tall;
  }
  return path;
}

export function CodeImage(props: CodeImageProps) {
  const [space, setSpace] = useState(0);
  const bars = props.kind === 'bars';
  const margin = bars ? 0 : SQUARE_QUIET;
  const rows = bars ? [props.modules] : props.modules;
  const across = (rows[0]?.length ?? 0) + margin * 2;
  const down = rows.length + margin * 2;
  // Every module gets the same whole number of pixels, or its edges blur.
  const ratio = PixelRatio.get();
  const unit = Math.floor((space * ratio) / across) / ratio;
  const size =
    unit > 0
      ? { width: unit * across, height: bars ? '100%' : unit * down }
      : { width: '100%', height: '100%' };
  return (
    <View
      style={bars ? styles.bars : styles.matrix(across / down)}
      onLayout={(e) => setSpace(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
    >
      <Svg {...size} viewBox={`0 0 ${across} ${down}`} preserveAspectRatio="none">
        <Rect x={0} y={0} width={across} height={down} fill={PAPER} />
        <Path d={darkPath(rows, margin)} fill={INK} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  bars: {
    width: '100%',
    // Tall enough for a phone camera held at arm's length.
    height: theme.size.avatarLg * 2,
    alignItems: 'center',
    backgroundColor: PAPER,
    borderRadius: theme.radius.sm,
    overflow: 'hidden',
  },
  matrix: (aspectRatio: number) => ({
    width: '100%',
    // A square needs less room than a code that is wider than it is tall.
    maxWidth: aspectRatio > 1.5 ? theme.size.sheetMaxWidth : theme.size.sheetMaxWidth / 2,
    aspectRatio,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    backgroundColor: PAPER,
    borderRadius: theme.radius.sm,
    overflow: 'hidden',
  }),
}));
