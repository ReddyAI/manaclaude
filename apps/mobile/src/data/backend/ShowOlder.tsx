import { HStack } from '../../design/components/Layout';
import { Button } from '../../design/components/Button';

/** "Show older" under a list the Worker pages (Codex's #73). Hidden on the last page. */
export function ShowOlder({
  more,
  loading,
  onPress,
  testID,
}: {
  more: boolean;
  loading: boolean;
  onPress: () => void;
  testID: string;
}) {
  if (!more) return null;
  return (
    <HStack>
      <Button
        label="Show older"
        size="sm"
        variant="ghost"
        loading={loading}
        onPress={onPress}
        testID={testID}
      />
    </HStack>
  );
}
