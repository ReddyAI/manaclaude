import { useState } from 'react';
import { Button } from '../../../design/components/Button';
import { useSettings } from '../../../data/settingsStore';
import { CARD_NAMES, GOAL_LABEL, homeOrder } from '../../dashboard/cardOrder';
import { HomeCardsSheet } from '../../dashboard/HomeCardsSheet';
import { WelcomeSurveySheet } from '../../dashboard/WelcomeSurvey';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

/** Home's cards: pick and order them yourself, or let the first-run survey's answers do it. */
export function HomeGoalsSection() {
  const settings = useSettings();
  const [open, setOpen] = useState<'cards' | 'survey' | null>(null);
  const goals = settings.dashboardGoals ?? [];
  const cards = homeOrder(settings).map((id) => CARD_NAMES[id].label);
  return (
    <SettingsGroup title="Cards on Home">
      <SettingsRow
        id="homeCards"
        label="Cards"
        description={
          cards.length > 0 ? `${cards.join(', ')}.` : 'None. Only the number at the top.'
        }
        testID="home-cards-now"
        below
        control={
          <Button
            label="Choose cards"
            size="sm"
            variant="secondary"
            onPress={() => setOpen('cards')}
            testID="home-cards-open"
          />
        }
      />
      <SettingsRow
        id="homeGoals"
        description={
          goals.length > 0
            ? `${goals.map((g) => GOAL_LABEL[g]).join(', ')}. The cards for these come first.`
            : 'Answer in a few taps and the cards that fit come first.'
        }
        below
        control={
          <Button
            label={goals.length > 0 ? 'Retake the survey' : 'Take the survey'}
            size="sm"
            variant="secondary"
            onPress={() => setOpen('survey')}
            testID="home-goals-retake"
          />
        }
      />
      <HomeCardsSheet visible={open === 'cards'} onClose={() => setOpen(null)} />
      <WelcomeSurveySheet
        visible={open === 'survey'}
        onClose={() => setOpen(null)}
        initial={goals}
      />
    </SettingsGroup>
  );
}
