import { Button } from '../../../design/components/Button';
import { Switch } from '../../../design/components/Controls';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { goTo } from '../../../navigation/navigate';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

/**
 * Budget and planning settings (session C): Flex mode, rollover default and
 * a way into the retirement assumptions.
 */
export function BudgetsSection() {
  const settings = useSettings();
  return (
    <SettingsGroup title="Budgets and planning">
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
      <SettingsRow
        id="retirement"
        control={
          <Button
            label="Open"
            variant="secondary"
            size="sm"
            onPress={() => goTo('/planning')}
            testID="setting-open-planning"
          />
        }
      />
    </SettingsGroup>
  );
}
