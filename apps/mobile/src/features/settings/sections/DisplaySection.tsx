import { DISPLAY_CURRENCY_MODES, type DisplayCurrencyMode } from '@manaclaude/shared';
import { SegmentedControl } from '../../../design/components/Controls';
import { ListRow } from '../../../design/components/ListRow';
import { haptic } from '../../../design/haptics';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { MODE_HELP } from '../../currency/CurrencyChip';
import { useMoneyDisplay } from '../../currency/useMoneyDisplay';
import { SettingSpot } from '../find/SettingSpot';
import { RateRow } from './RateRow';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

/** Display currency and dashboard layout (session A owns this section). */
export function DisplaySection() {
  const settings = useSettings();
  const { primaryCurrency, secondaryCurrency } = useMoneyDisplay();
  const names: Record<DisplayCurrencyMode, string> = {
    USD: 'USD',
    INR: 'INR',
    BOTH: `${primaryCurrency} + ${secondaryCurrency}`,
    NATIVE: "Each account's own currency",
  };
  return (
    <>
      <SettingSpot id="currency">
        <SettingsGroup title="Display currency">
          {DISPLAY_CURRENCY_MODES.map((mode) => (
            <ListRow
              key={mode}
              title={names[mode]}
              subtitle={MODE_HELP[mode]}
              chosen={settings.displayCurrencyMode === mode}
              onPress={() => {
                haptic('selection');
                updateSettings({ displayCurrencyMode: mode });
              }}
              testID={`display-currency-${mode}`}
            />
          ))}
          <RateRow />
        </SettingsGroup>
      </SettingSpot>
      <SettingsGroup title="Layout">
        <SettingsRow
          id="homeLayout"
          label="Home"
          below
          control={
            <SegmentedControl
              accessibilityLabel="Dashboard layout"
              value={settings.dashboardLayout}
              onChange={(dashboardLayout) => updateSettings({ dashboardLayout })}
              options={[
                { value: 'widgets', label: 'Widgets' },
                { value: 'safe_to_spend', label: 'Safe to spend' },
              ]}
            />
          }
        />
      </SettingsGroup>
    </>
  );
}
