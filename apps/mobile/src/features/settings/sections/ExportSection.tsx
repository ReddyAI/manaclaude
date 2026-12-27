import { useState } from 'react';
import { formatMonth, monthOf, todayLocal } from '@manaclaude/shared';
import { Button } from '../../../design/components/Button';
import { HStack, VStack } from '../../../design/components/Layout';
import { Text } from '../../../design/components/Text';
import { haptic } from '../../../design/haptics';
import { useLookups } from '../../../data/selectors';
import { useFinance } from '../../../data/store';
import { useMoneyDisplay } from '../../currency/useMoneyDisplay';
import { makeAllData } from '../../export/exportAll';
import { keepFile, SAVE_LABEL, saveFile, type MadeFile } from '../../export/saveFile';
import { transactionsCsv } from '../../export/transactionsCsv';
import type { SettingId } from '../find/settingsIndex';
import { SettingsGroup, SettingsRow } from '../SettingsRow';

/** Taking the data out: all transactions as a spreadsheet, or everything in one file. */
export function ExportSection() {
  const data = useFinance();
  const lookups = useLookups();
  const { reportCurrency } = useMoneyDisplay();
  const rows = data.transactions.filter((t) => !t.isSplitParent);
  const first = rows.reduce((min, t) => (t.date < min ? t.date : min), todayLocal());

  return (
    <SettingsGroup title="Export your data">
      <ExportRow
        id="exportTransactions"
        label="Transactions"
        description={
          rows.length === 0
            ? 'There are none yet.'
            : `All ${rows.length.toLocaleString('en-US')} since ${formatMonth(monthOf(first))} as a spreadsheet (CSV), with category, account, tags and notes. For some of them, filter the list in Transactions and export that.`
        }
        disabled={rows.length === 0}
        make={async () => ({
          file: {
            name: `transactions-${todayLocal()}.csv`,
            type: 'text/csv',
            content: transactionsCsv(data.transactions, data, lookups, reportCurrency),
          },
        })}
        testID="export-transactions"
      />
      <ExportRow
        id="exportAll"
        label="Everything"
        description="One ZIP file with a spreadsheet each for transactions, accounts, balances by day, budgets, bills, goals, holdings, trades, receipts, orders and gift cards, and all of it together in one file for other programs. It has the codes of your gift cards, so keep it to yourself. Bank logins, keys, photos of receipts and imported files aren't in it."
        make={async () => {
          const { file, missing, stale } = await makeAllData(reportCurrency);
          return {
            file,
            note:
              missing.length > 0
                ? `Without your ${missing.join(' and ')}: the backend couldn't be reached.`
                : stale
                  ? "It has what the app loaded last: the backend couldn't be reached."
                  : undefined,
          };
        }}
        testID="export-everything"
      />
    </SettingsGroup>
  );
}

type Way = 'keep' | 'send';

function ExportRow({
  id,
  label,
  description,
  disabled,
  make,
  testID,
}: {
  id: SettingId;
  label: string;
  description: string;
  disabled?: boolean;
  /** Makes the file. `note` is what to know about it. */
  make: () => Promise<{ file: MadeFile; note?: string }>;
  testID: string;
}) {
  const [busy, setBusy] = useState<Way | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);

  const run = async (way: Way) => {
    setBusy(way);
    setSaid(null);
    try {
      const { file, note } = await make();
      let kept = true;
      if (way === 'keep' && keepFile) kept = await keepFile(file);
      else await saveFile(file);
      if (kept) {
        haptic('confirm');
        const done = way === 'keep' ? `Saved ${file.name}.` : null;
        const text = [done, note].filter(Boolean).join(' ');
        setSaid(text ? { text } : null);
      }
    } catch {
      haptic('reject');
      setSaid({ text: 'The file could not be saved. Try again.', bad: true });
    }
    setBusy(null);
  };
  const button = (way: Way, text: string) => (
    <Button
      label={text}
      icon={way === 'send' && SAVE_LABEL === 'Share' ? 'share-2' : 'download'}
      variant="secondary"
      size="sm"
      loading={busy === way}
      disabled={disabled || (busy !== null && busy !== way)}
      onPress={() => void run(way)}
      accessibilityLabel={`${text}: ${label.toLowerCase()}`}
      testID={`${testID}-${way}`}
    />
  );

  return (
    <SettingsRow
      id={id}
      label={label}
      description={description}
      below
      control={
        <VStack gap="sm">
          <HStack gap="sm" wrap>
            {keepFile ? button('keep', 'Save to this phone') : null}
            {button('send', SAVE_LABEL)}
          </HStack>
          {said ? (
            <Text
              variant="caption"
              tone={said.bad ? 'danger' : 'muted'}
              accessibilityLiveRegion="polite"
              testID={`${testID}-said`}
            >
              {said.text}
            </Text>
          ) : null}
        </VStack>
      }
    />
  );
}
