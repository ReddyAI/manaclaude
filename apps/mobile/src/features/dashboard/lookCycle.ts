import { LOOKS, type Look } from '@manaclaude/shared';
import { AccessibilityInfo } from 'react-native';
import { haptic } from '../../design/haptics';
import { LOOK_LABELS } from '../../design/tokens';
import { getSettings, updateSettings } from '../../data/settingsStore';

/** The look after `look` in Settings > Appearance order: Midnight, Warm, Compact, then round again. */
export function nextLook(look: Look): Look {
  const i = LOOKS.indexOf(look);
  return LOOKS[(i + 1) % LOOKS.length] ?? LOOKS[0]!;
}

/**
 * Long-press on the dashboard header: switch to the next look for a quick
 * comparison. Saved the same way as picking it in Settings > Appearance.
 */
export function cycleLook(): Look {
  const look = nextLook(getSettings().look);
  haptic('selection');
  updateSettings({ look });
  AccessibilityInfo.announceForAccessibility(`${LOOK_LABELS[look].name} look`);
  return look;
}
