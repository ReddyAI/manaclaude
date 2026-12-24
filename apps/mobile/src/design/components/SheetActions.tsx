import { useContext, type ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { ScrollsUnderFooter } from './BottomSheet';
import { Button } from './Button';
import { Text } from './Text';

/**
 * The buttons at the foot of a sheet (`BottomSheet`'s `footer`). The one that
 * does what the sheet is for fills the row: give it `fullWidth`. Something else
 * to do, such as Remove or Skip, stands to its left as `aside`. There is no
 * Cancel: every sheet closes by dragging it down, tapping beside it or going
 * back. `note` is what went wrong, right above the button it is about. A line
 * sets the buttons apart when the content goes on under them; `apart` draws it
 * always.
 */
export function SheetActions({
  children,
  aside,
  note,
  apart = false,
}: {
  children: ReactNode;
  aside?: ReactNode;
  note?: ReactNode;
  apart?: boolean;
}) {
  const scrolls = useContext(ScrollsUnderFooter);
  return (
    <View
      style={[styles.actions, scrolls || apart ? styles.line : null, scrolls ? styles.flush : null]}
    >
      {note}
      <View style={styles.row}>
        {aside}
        <View style={styles.main}>{children}</View>
      </View>
    </View>
  );
}

/**
 * Asks once more before something that can't be undone, in place of the
 * sheet's usual buttons. The way out stands on the left, where Delete and
 * Remove stood, so a double tap never goes through.
 */
export function SheetConfirm({
  question,
  label,
  keepLabel = 'Keep it',
  loading = false,
  onConfirm,
  onKeep,
  testID,
  questionTestID = `${testID}-confirm`,
}: {
  /** What will happen, in a sentence or two. */
  question: string;
  /** What the button does: "Delete", "Merge". */
  label: string;
  keepLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onKeep: () => void;
  /** The button that goes ahead. */
  testID: string;
  questionTestID?: string;
}) {
  return (
    <SheetActions
      apart
      note={
        <Text variant="body" testID={questionTestID}>
          {question}
        </Text>
      }
      aside={
        <Button
          label={keepLabel}
          variant="secondary"
          disabled={loading}
          onPress={onKeep}
          testID={`${testID}-keep`}
        />
      }
    >
      <Button
        label={label}
        variant="danger"
        loading={loading}
        onPress={onConfirm}
        fullWidth
        testID={testID}
      />
    </SheetActions>
  );
}

/**
 * Above a pinned button that was tapped while a field is wrong: the field, with
 * what is wrong with it, may have scrolled out of view.
 */
export function FieldsToFix({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <Text variant="caption" tone="danger" testID="fields-to-fix">
      Fix the field marked in red first.
    </Text>
  );
}

/** `ListRow`s inside a sheet, from edge to edge, so their text lines up with the rest. */
export function SheetRows({ children }: { children: ReactNode }) {
  return <View style={styles.rows}>{children}</View>;
}

const styles = StyleSheet.create((theme) => ({
  actions: { gap: theme.space.sm },
  // From one edge of the sheet to the other.
  line: {
    borderTopWidth: theme.size.hairline,
    borderTopColor: theme.colors.border,
    paddingTop: theme.space.md,
    marginHorizontal: { xs: -theme.space.lg, md: -theme.space.xl },
    paddingHorizontal: { xs: theme.space.lg, md: theme.space.xl },
  },
  // Right where the content is cut off.
  flush: { marginTop: -theme.space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.space.sm },
  main: { flex: 1 },
  rows: { marginHorizontal: -theme.space.lg },
}));
