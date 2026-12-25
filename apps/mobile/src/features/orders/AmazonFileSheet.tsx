import { useState } from 'react';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { VStack } from '../../design/components/Layout';
import { SheetActions } from '../../design/components/SheetActions';
import { Steps } from '../../design/components/Steps';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { pickOrderFile } from './pickOrderFile';

const STEPS = [
  'On Amazon, open Account, then Request your data, and ask for Your Orders.',
  'Amazon sends an email with a ZIP file. Open it.',
  'Choose the file Retail.OrderHistory.1.csv here.',
];

/** How to get Amazon's own file of past orders, and the button that reads it. */
export function AmazonFileSheet({
  visible,
  onClose,
  onPicked,
}: {
  visible: boolean;
  onClose: () => void;
  onPicked: (text: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(visible);
  if (visible !== open) {
    setOpen(visible);
    if (visible) setError(null);
  }

  const choose = async () => {
    setPicking(true);
    setError(null);
    const picked = await pickOrderFile();
    setPicking(false);
    if (!picked) return;
    if ('error' in picked) {
      setError(picked.error);
      return;
    }
    haptic('tap');
    onPicked(picked.text);
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Amazon's order file"
      testID="orders-file-sheet"
      footer={
        <SheetActions
          note={
            error ? (
              <Text variant="caption" tone="danger" testID="orders-file-error">
                {error}
              </Text>
            ) : null
          }
        >
          <Button
            label="Choose the file"
            icon="file-up"
            loading={picking}
            onPress={() => void choose()}
            fullWidth
            yours
            testID="orders-choose-file"
          />
        </SheetActions>
      }
    >
      <VStack gap="md">
        <Steps steps={STEPS} />
        <Text variant="caption" tone="muted">
          The file is read on this device. Only order numbers, dates, item names and amounts are
          sent to your backend.
        </Text>
      </VStack>
    </BottomSheet>
  );
}
