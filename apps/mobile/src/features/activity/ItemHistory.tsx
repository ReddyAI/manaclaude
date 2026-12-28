import { useState } from 'react';
import { formatShortDate, todayLocal, type Change, type Id } from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { HStack, VStack } from '../../design/components/Layout';
import { SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { changesError, loadChanges } from './activityApi';
import { timeText, whoText } from './activityText';
import { ChangeRow, useNames } from './ChangeRows';

/**
 * "History" on the page of one thing: its own changes, newest first. Asked for
 * only when it is opened, so looking at a transaction costs no request more.
 */
export function ItemHistory({ item }: { item: Id }) {
  const ready = isBackendReady(useBackendConfig());
  const names = useNames();
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!ready) return null;

  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      setChanges((await loadChanges({ item })).changes);
    } catch (e) {
      if (!isSuperseded(e)) setError(changesError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <VStack gap="sm" testID="item-history">
      <Text variant="label" tone="muted">
        History
      </Text>
      {error ? (
        <Text variant="caption" tone="muted" testID="item-history-error">
          {error}
        </Text>
      ) : null}
      {changes === null ? (
        <HStack>
          <Button
            label="Show what changed"
            icon="clock"
            variant="secondary"
            size="sm"
            loading={busy}
            onPress={() => void load()}
            testID="item-history-show"
          />
        </HStack>
      ) : changes.length === 0 ? (
        <Text variant="caption" tone="muted" testID="item-history-empty">
          Nobody changed it in the last half year.
        </Text>
      ) : (
        changes.map((change) => (
          <VStack key={change.id} gap="xxs">
            <Text variant="caption" tone="muted">
              {[
                whoText(change),
                `${formatShortDate(todayLocal(new Date(change.at)), todayLocal())}, ${timeText(change.at)}`,
              ].join(' · ')}
            </Text>
            <SheetRows>
              <ChangeRow change={{ ...change, item: null }} names={names} />
            </SheetRows>
          </VStack>
        ))
      )}
    </VStack>
  );
}
