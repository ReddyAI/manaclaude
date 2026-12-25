import { Platform, Share } from 'react-native';
import { copyText } from '../assistants/copy';

/**
 * Hands a message to the phone's share sheet, where it goes to a chat or an
 * SMS. A browser copies it, to paste anywhere. Says which of the two happened,
 * or null when it was closed or failed.
 */
export async function shareMessage(message: string): Promise<'shared' | 'copied' | null> {
  if (Platform.OS === 'web') return (await copyText(message)) ? 'copied' : null;
  try {
    const result = await Share.share({ message });
    return result.action === Share.dismissedAction ? null : 'shared';
  } catch {
    return (await copyText(message)) ? 'copied' : null;
  }
}
