import {
  formatShortDate,
  todayLocal,
  type FinanceDataset,
  type RulePreviewResponse,
} from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { useFinance } from '../../data/store';

/** Plain names for the fields a rule changes. */
const FIELD: Record<string, string> = {
  categoryId: 'category',
  tagIds: 'tags',
  excluded: 'left out of reports',
  reviewed: 'reviewed',
  kind: 'kind',
  name: 'name',
  notes: 'notes',
};

/** One sample as a line: the transaction's name and what would change. */
export function sampleText(
  sample: RulePreviewResponse['samples'][number],
  data: Pick<FinanceDataset, 'transactions' | 'categories'>,
): string {
  const txn = data.transactions.find((t) => t.id === sample.transactionId);
  const parts = Object.keys(sample.after).map((field) => {
    if (field === 'categoryId') {
      const name = (id: unknown) =>
        data.categories.find((c) => c.id === id)?.name ?? (id ? 'another category' : 'none');
      return `category ${name(sample.before.categoryId)} to ${name(sample.after.categoryId)}`;
    }
    return FIELD[field] ?? field;
  });
  const who = txn ? `${formatShortDate(txn.date, todayLocal())} ${txn.name}` : 'A transaction';
  return `${who}: ${parts.join(', ')}${sample.changedByRule ? '' : ' (another rule)'}`;
}

export function previewCounts(p: RulePreviewResponse): string {
  if (p.changed === 0) return 'Saving changes no stored transaction.';
  const mine =
    p.changedByRule === p.changed
      ? ''
      : ` This rule makes ${p.changedByRule} of those changes; the rest come from your other rules running again.`;
  return `Saving and applying changes ${p.changed} stored ${p.changed === 1 ? 'transaction' : 'transactions'}.${mine}`;
}

/**
 * What saving a rule would do to stored transactions, from the Worker's
 * preview, with the two ways to save: applied to what is stored, or only
 * for transactions that arrive from now on.
 */
export function RulePreviewCard({
  preview,
  busy,
  onApply,
  onFutureOnly,
}: {
  preview: RulePreviewResponse;
  busy: 'apply' | 'future' | null;
  onApply: () => void;
  onFutureOnly: () => void;
}) {
  const data = useFinance();
  return (
    <Card>
      <VStack gap="sm" testID="rule-preview">
        <Text variant="bodyStrong" testID="rule-preview-counts">
          {previewCounts(preview)}
        </Text>
        {preview.samples.map((s) => (
          <Text key={s.transactionId} variant="caption" tone="muted" testID="rule-preview-sample">
            {sampleText(s, data)}
          </Text>
        ))}
        <HStack gap="sm" wrap>
          <Button
            label="Save and apply"
            loading={busy === 'apply'}
            disabled={busy !== null}
            onPress={onApply}
            testID="rule-save-apply"
          />
          <Button
            label="Save for new only"
            variant="secondary"
            loading={busy === 'future'}
            disabled={busy !== null}
            onPress={onFutureOnly}
            testID="rule-save-future"
          />
        </HStack>
        <Text variant="caption" tone="faint">
          Save for new only leaves stored transactions as they are; the rule runs on transactions
          that arrive from now on.
        </Text>
      </VStack>
    </Card>
  );
}
