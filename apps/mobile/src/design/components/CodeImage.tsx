import { View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { StyleSheet } from 'react-native-unistyles';

/**
 * A barcode or QR code for a cashier's scanner. Scanners need dark bars on a
 * light ground, so the code is black on white in every theme and look; that
 * is why these two colours are not theme tokens. Pass the modules the
 * encoder made, quiet zone included for bars (QR adds its own here).
 */
const INK = '#000000';
const PAPER = '#FFFFFF';
const QR_QUIET = 4;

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

export function CodeImage(props: CodeImageProps) {
  if (props.kind === 'bars') {
    const width = props.modules.length;
    return (
      <View
        style={styles.bars}
        accessible
        accessibilityRole="image"
        accessibilityLabel={props.accessibilityLabel}
        testID={props.testID}
      >
        <Svg width="100%" height="100%" viewBox={`0 0 ${width} 1`} preserveAspectRatio="none">
          <Rect x={0} y={0} width={width} height={1} fill={PAPER} />
          {darkRuns(props.modules).map(([x, w]) => (
            <Rect key={x} x={x} y={0} width={w} height={1} fill={INK} />
          ))}
        </Svg>
      </View>
    );
  }
  const size = props.modules.length + QR_QUIET * 2;
  return (
    <View
      style={styles.matrix}
      accessible
      accessibilityRole="image"
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`}>
        <Rect x={0} y={0} width={size} height={size} fill={PAPER} />
        {props.modules.flatMap((row, y) =>
          darkRuns(row).map(([x, w]) => (
            <Rect
              key={`${y}-${x}`}
              x={x + QR_QUIET}
              y={y + QR_QUIET}
              width={w}
              height={1}
              fill={INK}
            />
          )),
        )}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  bars: {
    width: '100%',
    // Tall enough for a phone camera held at arm's length.
    height: theme.size.avatarLg * 2,
    backgroundColor: PAPER,
    borderRadius: theme.radius.sm,
    overflow: 'hidden',
  },
  matrix: {
    width: '100%',
    maxWidth: theme.size.sheetMaxWidth / 2,
    aspectRatio: 1,
    alignSelf: 'center',
    backgroundColor: PAPER,
    borderRadius: theme.radius.sm,
    overflow: 'hidden',
  },
}));
