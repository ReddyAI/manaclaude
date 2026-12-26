import type { AiTrouble } from '@manaclaude/shared';
import { BackendError } from '../../data/backend/client';
import { Button } from '../../design/components/Button';
import { openOutside } from '../../navigation/outside';

/** Where ChatGPT shows how much of a plan is used, by which app, and when there is more. */
export const CHATGPT_USAGE = 'https://chatgpt.com/settings/usage';

/** What went wrong with the AI, when there is a button for it. */
export const troubleOf = (e: unknown): AiTrouble | undefined =>
  e instanceof BackendError ? e.trouble : undefined;

/**
 * What to do when a plan's limit is used up. OpenAI asks apps that sign in
 * with ChatGPT to offer this first, under this name.
 */
export function ManageUsage({ testID = 'ai-manage-usage' }: { testID?: string }) {
  return (
    <Button
      label="Manage usage"
      size="sm"
      onPress={() => void openOutside(CHATGPT_USAGE)}
      accessibilityLabel="Manage usage in ChatGPT"
      yours
      testID={testID}
    />
  );
}
