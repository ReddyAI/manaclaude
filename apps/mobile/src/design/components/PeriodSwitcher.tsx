import { IconButton } from './Button';
import { HStack } from './Layout';
import { Text } from './Text';

/** The month, week or year a page shows, with a step each way. Sits right of the page's number. */
export function PeriodSwitcher({
  label,
  unit,
  onStep,
  canGoBack,
  canGoForward,
  testID,
}: {
  label: string;
  unit: 'month' | 'week' | 'year';
  onStep: (by: -1 | 1) => void;
  canGoBack: boolean;
  canGoForward: boolean;
  /** On the label. */
  testID?: string;
}) {
  return (
    <HStack gap="xxs">
      <IconButton
        icon="chevron-left"
        size="sm"
        accessibilityLabel={`Previous ${unit}`}
        disabled={!canGoBack}
        onPress={() => onStep(-1)}
      />
      <Text variant="label" numeric testID={testID}>
        {label}
      </Text>
      <IconButton
        icon="chevron-right"
        size="sm"
        accessibilityLabel={`Next ${unit}`}
        disabled={!canGoForward}
        onPress={() => onStep(1)}
      />
    </HStack>
  );
}
