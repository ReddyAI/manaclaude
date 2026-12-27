import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { VStack } from '../../design/components/Layout';

/** Both kinds of code, with room for the spaces and dashes people type. */
const LONGEST = { app: 7, backup: 16 };

/** Six digits from the authenticator app, or one of the backup codes when it isn't there. */
export function CodeField({
  value,
  onChangeText,
  backup,
  onBackup,
  error,
  disabled = false,
  onSubmit,
}: {
  value: string;
  onChangeText: (code: string) => void;
  /** A backup code is being typed. */
  backup: boolean;
  /** Switches between the two. Without it only the app's code will do. */
  onBackup?: (backup: boolean) => void;
  error?: string | null;
  disabled?: boolean;
  onSubmit?: () => void;
}) {
  return (
    <VStack gap="xs" align="stretch">
      <TextField
        label={backup ? 'Backup code' : 'Code from your authenticator app'}
        value={value}
        onChangeText={onChangeText}
        placeholder={backup ? '12 letters' : '6 digits'}
        keyboardType={backup ? 'default' : 'number-pad'}
        maxLength={backup ? LONGEST.backup : LONGEST.app}
        autoCapitalize={backup ? 'characters' : 'none'}
        autoCorrect={false}
        autoComplete="one-time-code"
        error={error ?? undefined}
        editable={!disabled}
        onSubmitEditing={onSubmit}
        secret
        testID="two-step-code"
      />
      {onBackup ? (
        <Button
          label={backup ? 'Use the authenticator app' : 'Use a backup code'}
          size="sm"
          variant="ghost"
          disabled={disabled}
          onPress={() => {
            onChangeText('');
            onBackup(!backup);
          }}
          testID="two-step-other-code"
        />
      ) : null}
    </VStack>
  );
}
