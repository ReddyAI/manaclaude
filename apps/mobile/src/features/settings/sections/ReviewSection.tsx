import { ASK_ABOUT, type AskAbout } from '@manaclaude/shared';
import { ListRow } from '../../../design/components/ListRow';
import { haptic } from '../../../design/haptics';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { goTo } from '../../../navigation/navigate';
import { FILED_PATH } from '../../transactions/filters';
import { SettingSpot } from '../find/SettingSpot';
import { settingOf } from '../find/settingsIndex';
import { SettingsGroup } from '../SettingsRow';

export const ASK_ABOUT_TITLE: Record<AskAbout, string> = {
  unclear: "What's unclear",
  everything: 'Everything new',
  nothing: 'Nothing',
};
const HELP: Record<AskAbout, string> = {
  unclear:
    'No category or a doubtful one, an amount far above the usual, a second charge, money that fits no purchase, a purchase like one you shared.',
  everything: 'Each new transaction waits until you have looked at it.',
  nothing: 'No transaction waits for you. Alerts still come.',
};

/** Which new entries wait to be looked at. It changes no total, and another choice brings them back. */
export function ReviewSection() {
  const { askAbout = 'unclear' } = useSettings();
  return (
    <>
      <SettingSpot id="askAbout">
        <SettingsGroup title="What to ask me about">
          {ASK_ABOUT.map((choice) => (
            <ListRow
              key={choice}
              title={ASK_ABOUT_TITLE[choice]}
              subtitle={HELP[choice]}
              subtitleLines={4}
              chosen={askAbout === choice}
              onPress={() => {
                haptic('selection');
                updateSettings({ askAbout: choice });
              }}
              testID={`ask-about-${choice}`}
            />
          ))}
        </SettingsGroup>
      </SettingSpot>
      <SettingsGroup title="The rest">
        <SettingSpot id="filed">
          <ListRow
            title={settingOf('filed').name}
            subtitle={settingOf('filed').help}
            subtitleLines={2}
            showChevron
            onPress={() => goTo(FILED_PATH)}
            testID="ask-about-filed"
          />
        </SettingSpot>
      </SettingsGroup>
    </>
  );
}
