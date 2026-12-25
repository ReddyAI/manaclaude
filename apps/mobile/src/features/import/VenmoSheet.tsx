import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { VStack } from '../../design/components/Layout';
import { SheetActions } from '../../design/components/SheetActions';
import { Steps } from '../../design/components/Steps';
import { Text } from '../../design/components/Text';

const STEPS = [
  'In a web browser, sign in at venmo.com and open Statements.',
  'Pick a month, then press Download CSV.',
  'Choose that file here. Do the same for each month you want.',
];

/** How to get Venmo's statement, and the button that picks it. */
export function VenmoSheet({
  visible,
  onClose,
  picking,
  onChoose,
}: {
  visible: boolean;
  onClose: () => void;
  picking: boolean;
  onChoose: () => void;
}) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Venmo's statement"
      testID="import-venmo-sheet"
      footer={
        <SheetActions>
          <Button
            label="Choose the file"
            icon="file-up"
            loading={picking}
            onPress={onChoose}
            fullWidth
            yours
            testID="import-venmo-choose"
          />
        </SheetActions>
      }
    >
      <VStack gap="md">
        <Steps steps={STEPS} />
        <Text variant="caption" tone="muted">
          {`Your bank only says "VENMO PAYMENT". The statement says who it was and what for, and both go on the bank's line, so nothing counts twice. What you paid from your Venmo balance goes in an account called Venmo.`}
        </Text>
      </VStack>
    </BottomSheet>
  );
}
