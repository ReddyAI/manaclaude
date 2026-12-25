import { THINKING_NAMES, type ThinkingLevel } from '@manaclaude/shared';
import { BottomSheet } from '../../../design/components/BottomSheet';
import { VStack } from '../../../design/components/Layout';
import { ListRow } from '../../../design/components/ListRow';
import { SheetRows } from '../../../design/components/SheetActions';
import { Text } from '../../../design/components/Text';
import { THINKING_NOTES } from './choice';

/** How hard the model thinks, from the levels it takes. */
export function ThinkingSheet({
  levels,
  picked,
  canLeave,
  visible,
  onPick,
  onClose,
}: {
  levels: readonly ThinkingLevel[];
  picked: ThinkingLevel | null;
  /** Offers to leave it to the service, for one the app knows nothing about. */
  canLeave: boolean;
  visible: boolean;
  onPick: (level: ThinkingLevel | undefined) => void;
  onClose: () => void;
}) {
  const row = (level: ThinkingLevel | null, title: string, note: string) => (
    <ListRow
      key={title}
      title={title}
      subtitle={note}
      chosen={picked === level}
      onPress={() => {
        onPick(level ?? undefined);
        onClose();
      }}
      testID={`ai-thinking-${level ?? 'service'}`}
    />
  );
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Thinking" testID="ai-thinking-sheet">
      <VStack gap="md">
        <Text variant="body" tone="muted">
          How long it may think over what you ask before it answers. Sorting purchases and reading
          receipts always get low.
        </Text>
        <SheetRows>
          {canLeave ? row(null, 'Up to the service', 'It gets no level from the app') : null}
          {levels.map((l) => row(l, THINKING_NAMES[l], THINKING_NOTES[l]))}
        </SheetRows>
      </VStack>
    </BottomSheet>
  );
}
