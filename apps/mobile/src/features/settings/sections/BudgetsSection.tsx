import { Switch } from '../../../design/components/Controls';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

/**
 * Budget settings: Flex mode and the rollover default. What the retirement
 * plan assumes is on the Planning page itself.
 */
export function BudgetsSection() {
  const settings = useSettings();
  return (
    <SettingsGroup title="Budgets">
      <SettingsRow
        id="flex"
        control={
          <Switch
            value={settings.flexBudgeting ?? false}
            onValueChange={(flexBudgeting) => updateSettings({ flexBudgeting })}
            accessibilityLabel="Flex budgeting"
            testID="setting-flex"
          />
        }
      />
      <SettingsRow
        id="rollover"
        control={
          <Switch
            value={settings.defaultRollover ?? false}
            onValueChange={(defaultRollover) => updateSettings({ defaultRollover })}
            accessibilityLabel="Roll over by default"
            testID="setting-rollover"
          />
        }
      />
    </SettingsGroup>
  );
}
