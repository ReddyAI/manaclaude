import { useState } from 'react';
import type { DashboardGoal } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { isSettingsLoaded, updateSettings, useSettings } from '../../data/settingsStore';
import { GOAL_CHOICES } from './cardOrder';

/**
 * "What do you want Billionaire to help with?" Pick any; the picks put the
 * cards that serve them at the top of Home, in the order picked. Skipping
 * keeps the usual order and the answers you had.
 */
export function WelcomeSurveySheet({
  visible,
  onClose,
  initial,
}: {
  visible: boolean;
  onClose: () => void;
  initial?: readonly DashboardGoal[];
}) {
  const [picked, setPicked] = useState<DashboardGoal[]>(() => [...(initial ?? [])]);
  const [wasVisible, setWasVisible] = useState(visible);
  // Opening again starts from the saved answers (derived state, set during render).
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setPicked([...(initial ?? [])]);
  }

  const toggle = (id: DashboardGoal) =>
    setPicked((p) => (p.includes(id) ? p.filter((g) => g !== id) : [...p, id]));

  const skip = () => {
    updateSettings({ welcomeSurveyDone: true });
    onClose();
  };
  const done = () => {
    updateSettings({ welcomeSurveyDone: true, dashboardGoals: picked });
    haptic('confirm');
    onClose();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={skip}
      title="What do you want Billionaire to help with?"
      scrollable
      testID="welcome-survey"
    >
      <VStack gap="md">
        <Text variant="caption" tone="muted" align="center">
          Pick any. Home puts what you pick first. You can change this in Settings.
        </Text>
        <HStack gap="sm" wrap justify="center">
          {GOAL_CHOICES.map((c) => (
            <Chip
              key={c.id}
              label={c.label}
              icon={c.icon}
              selected={picked.includes(c.id)}
              onPress={() => toggle(c.id)}
              testID={`welcome-goal-${c.id}`}
            />
          ))}
        </HStack>
        <VStack gap="xs">
          <Button
            label={picked.length === 0 ? 'Use the usual order' : 'Done'}
            onPress={done}
            fullWidth
            testID="welcome-survey-done"
          />
          <Button
            label="Skip"
            variant="ghost"
            onPress={skip}
            fullWidth
            testID="welcome-survey-skip"
          />
        </VStack>
      </VStack>
    </BottomSheet>
  );
}

/**
 * Shows the survey once, on the first launch with settings loaded from the
 * device. Never before settings load (so screen tests, which never load them,
 * don't see it); the browser tests save the flag before the app starts.
 */
export function WelcomeSurveyGate() {
  const { welcomeSurveyDone, dashboardGoals } = useSettings();
  const show = isSettingsLoaded() && !welcomeSurveyDone;
  return <WelcomeSurveySheet visible={show} onClose={() => {}} initial={dashboardGoals} />;
}
