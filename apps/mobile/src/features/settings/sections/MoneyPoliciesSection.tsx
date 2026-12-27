import { DEFAULT_MONEY_POLICIES, type MoneyPolicies } from '@manaclaude/shared';
import { Button } from '../../../design/components/Button';
import { Switch } from '../../../design/components/Controls';
import { updateSettings, useSettings } from '../../../data/settingsStore';
import { settingOf, type SettingId } from '../find/settingsIndex';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

type ToggleKey = 'transfers' | 'cardPayments' | 'investmentContributions' | 'loanPrincipal';

const TOGGLES: { key: ToggleKey; id: SettingId }[] = [
  { key: 'transfers', id: 'transfers' },
  { key: 'cardPayments', id: 'cardPayments' },
  { key: 'investmentContributions', id: 'investing' },
  { key: 'loanPrincipal', id: 'loanPrincipal' },
];

/** How money counts in reports (session B owns this section). Defaults come from the brief. */
export function MoneyPoliciesSection() {
  const settings = useSettings();
  const policies = settings.moneyPolicies;
  const set = (patch: Partial<MoneyPolicies>) =>
    updateSettings({ moneyPolicies: { ...policies, ...patch } });
  const isDefault = (Object.keys(DEFAULT_MONEY_POLICIES) as (keyof MoneyPolicies)[]).every(
    // A backend from before a policy was added doesn't send it.
    (k) => (policies[k] ?? DEFAULT_MONEY_POLICIES[k]) === DEFAULT_MONEY_POLICIES[k],
  );
  return (
    <SettingsGroup title="How money counts">
      {TOGGLES.map((t) => (
        <SettingsRow
          key={t.key}
          id={t.id}
          control={
            <Switch
              value={policies[t.key] === 'count'}
              onValueChange={(v) => set({ [t.key]: v ? 'count' : 'exclude' })}
              accessibilityLabel={settingOf(t.id).name}
            />
          }
        />
      ))}
      <SettingsRow
        id="refunds"
        control={
          <Switch
            value={policies.refunds === 'reduce_category'}
            onValueChange={(v) => set({ refunds: v ? 'reduce_category' : 'count_as_income' })}
            accessibilityLabel="Refunds reduce their category"
          />
        }
      />
      <SettingsRow
        id="cashBack"
        control={
          <Switch
            value={policies.cashBack === 'reduce_category'}
            onValueChange={(v) => set({ cashBack: v ? 'reduce_category' : 'leave_out' })}
            accessibilityLabel="Take cash back off spending"
          />
        }
      />
      <SettingsRow
        id="belowZero"
        control={
          <Switch
            value={policies.categoryFloor === 'none'}
            onValueChange={(v) => set({ categoryFloor: v ? 'none' : 'zero' })}
            accessibilityLabel="Allow a category to go below zero"
          />
        }
      />
      <SettingsRow
        id="pending"
        control={
          <Switch
            value={policies.pendingTransactions === 'include'}
            onValueChange={(v) => set({ pendingTransactions: v ? 'include' : 'exclude' })}
            accessibilityLabel="Include pending transactions"
          />
        }
      />
      {isDefault ? null : (
        <SettingsRow
          id="moneyDefaults"
          control={
            <Button
              label="Reset"
              variant="secondary"
              size="sm"
              onPress={() => updateSettings({ moneyPolicies: DEFAULT_MONEY_POLICIES })}
              testID="reset-money-policies"
            />
          }
        />
      )}
    </SettingsGroup>
  );
}
