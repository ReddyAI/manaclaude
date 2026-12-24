import { useState } from 'react';
import { Button } from '../../../design/components/Button';
import { HStack } from '../../../design/components/Layout';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { GOAL_LABEL } from '../../dashboard/cardOrder';
import { WelcomeSurveySheet } from '../../dashboard/WelcomeSurvey';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

/** The first-run survey's answers, which order the cards on Home: retake or reset. */
export function HomeGoalsSection() {
  const { dashboardGoals } = useSettings();
  const [open, setOpen] = useState(false);
  const goals = dashboardGoals ?? [];
  return (
    <SettingsGroup title="What Home shows first">
      <SettingsRow
        label="What you want help with"
        description={
          goals.length > 0
            ? `${goals.map((g) => GOAL_LABEL[g]).join(', ')}. Home shows these first.`
            : 'Nothing picked. Home shows its cards in the usual order.'
        }
        below
        control={
          <HStack gap="sm" wrap>
            <Button
              label="Retake the survey"
              size="sm"
              variant="secondary"
              onPress={() => setOpen(true)}
              testID="home-goals-retake"
            />
            <Button
              label="Reset to the usual order"
              size="sm"
              variant="ghost"
              disabled={goals.length === 0}
              onPress={() => updateSettings({ dashboardGoals: [], welcomeSurveyDone: true })}
              testID="home-goals-reset"
            />
          </HStack>
        }
      />
      <WelcomeSurveySheet visible={open} onClose={() => setOpen(false)} initial={goals} />
    </SettingsGroup>
  );
}
