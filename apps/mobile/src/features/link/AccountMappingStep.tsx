import { getConnector } from '@manaclaude/connectors/registry';
import {
  todayLocal,
  type AccountMappingCommitRequest,
  type AccountMappingPreview,
} from '@manaclaude/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Chip, TextField } from '../../design/components/Controls';
import { Divider, HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { refreshDataset } from '../../data/backend/sync';
import { useFinance } from '../../data/store';
import {
  carryPicks,
  choosable,
  defaultSyncFrom,
  mappingProblems,
  mappingsOf,
  type MappingPicks,
} from './accountMapping';
import { linkApi } from './linkApi';

const code = (e: unknown) => (e instanceof BackendError ? e.code : '');
const status = (e: unknown) => (e instanceof BackendError ? e.status : -1);

/**
 * After a SimpleFIN or Sophtron login made with "attach to accounts I already
 * have": for each of the login's accounts, keep it new or let it take over one
 * of yours from a chosen day. The Worker holds every sync of this login until
 * this is confirmed (an empty list is fine). Nothing is merged or deleted:
 * entries already in your account stay as they are.
 */
export function AccountMappingStep({
  connectionId,
  connectorId,
  onDone,
}: {
  connectionId: string;
  connectorId: string;
  onDone: () => void;
}) {
  const data = useFinance();
  const provider = getConnector(connectorId)?.name ?? 'The bank';
  const [preview, setPreview] = useState<AccountMappingPreview | null>(null);
  const [picks, setPicks] = useState<MappingPicks>({});
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // A commit whose answer did not arrive: sent again exactly as it was.
  const [unsure, setUnsure] = useState<AccountMappingCommitRequest | null>(null);
  // The Worker has no review waiting for this login.
  const [nothingWaiting, setNothingWaiting] = useState(false);
  const once = useRef(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  /** Reads the list and shows it; `why` explains a second read. */
  const load = useCallback(
    (why: string | null = null): Promise<void> =>
      linkApi.mappingPreview(connectionId).then(
        (next) => {
          if (!mounted.current) return;
          setError(null);
          setPreview(next);
          setPicks((old) => carryPicks(old, next));
          setNotice(why);
          setLoading(false);
        },
        (e: unknown) => {
          if (!mounted.current) return;
          if (code(e) === 'account_mapping_unavailable') setNothingWaiting(true);
          setError(errorText(e));
          setLoading(false);
        },
      ),
    [connectionId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (body: AccountMappingCommitRequest) => {
    if (once.current) return;
    once.current = true;
    setSending(true);
    setError(null);
    try {
      // A replayed answer (the first try was saved) is the same result: go on.
      await linkApi.mappingCommit(connectionId, body);
      setUnsure(null);
      await refreshDataset();
      if (!mounted.current) return;
      onDone();
    } catch (e) {
      if (!mounted.current) return;
      const c = code(e);
      const s = status(e);
      if (isSuperseded(e)) setError(errorText(e));
      else if (c === 'account_mapping_changed' || c === 'history_policy_changed') {
        setUnsure(null);
        await refreshDataset();
        setLoading(true);
        await load(
          'Your accounts or History sources changed while you were choosing, so the list was read again. Check your choices, then confirm.',
        );
      } else if (c === 'account_mapping_unavailable') {
        setUnsure(null);
        setNothingWaiting(true);
        setError(errorText(e));
      } else if (s === 0 || s >= 500) {
        // No answer: the Worker may have saved it. The same body again is safe.
        setUnsure(body);
        setError(
          "Your backend's answer didn't arrive, so it may or may not have saved your choices. Try again sends exactly the same choices; nothing is attached twice.",
        );
      } else {
        // account_mapping_history_conflict, invalid_account_mapping and the rest: say why, change nothing.
        setUnsure(null);
        setError(errorText(e));
      }
    } finally {
      once.current = false;
      if (mounted.current) setSending(false);
    }
  };

  if (loading && !preview)
    return (
      <Card>
        <HStack gap="sm" align="center">
          <ActivityIndicator />
          <Text variant="body">{`Reading the accounts of this ${provider} login...`}</Text>
        </HStack>
      </Card>
    );

  if (!preview)
    return (
      <Card>
        <VStack gap="md" testID="mapping-load-failed">
          <Text variant="body" tone="danger">
            {error ?? 'The accounts could not be read.'}
          </Text>
          {nothingWaiting ? (
            <Button label="Go on to the sync" onPress={onDone} testID="mapping-skip" />
          ) : (
            <Button
              label="Try again"
              onPress={() => {
                setLoading(true);
                void load();
              }}
              testID="mapping-retry-load"
            />
          )}
        </VStack>
      </Card>
    );

  const today = todayLocal();
  const open = choosable(preview);
  const problems = mappingProblems(preview, picks);
  const mappings = mappingsOf(preview, picks);
  const accountName = (id: string | null) =>
    data.accounts.find((a) => a.id === id)?.name ?? 'one of your accounts';

  return (
    <Card>
      <VStack gap="md" testID="mapping-step">
        <Text variant="headline">Which of your accounts does it fill?</Text>
        <Text variant="body" tone="muted">
          {`${provider} found ${preview.providerAccounts.length} ${preview.providerAccounts.length === 1 ? 'account' : 'accounts'}. Each one can become a new account, or take over an account you already have (kept by hand or from another login), from a day you choose. Entries already there stay as they are. Nothing syncs until you confirm.`}
        </Text>
        {notice ? (
          <Text variant="caption" tone="pending" testID="mapping-notice">
            {notice}
          </Text>
        ) : null}
        {preview.providerAccounts.map((p, i) => {
          const pick = picks[p.providerAccountId] ?? null;
          const label = `${p.name}${p.mask ? ` ··${p.mask}` : ''} · ${p.currency}`;
          return (
            <VStack key={p.providerAccountId} gap="xs" testID={`mapping-${p.providerAccountId}`}>
              {i > 0 ? <Divider /> : null}
              <Text variant="bodyStrong" numberOfLines={2}>
                {label}
              </Text>
              {p.linkedAccountId ? (
                <Text variant="caption" tone="muted">
                  {`Already fills "${accountName(p.linkedAccountId)}".`}
                </Text>
              ) : p.retired ? (
                <Text variant="caption" tone="muted">
                  This account was replaced at the bank, so it is left as it is.
                </Text>
              ) : p.candidates.length === 0 ? (
                <Text variant="caption" tone="muted">
                  Becomes a new account: none of yours has the same type and currency.
                </Text>
              ) : (
                <>
                  <HStack gap="xs" wrap>
                    <Chip
                      label="New account"
                      selected={pick === null}
                      onPress={() => setPicks((all) => ({ ...all, [p.providerAccountId]: null }))}
                      testID={`mapping-${p.providerAccountId}-new`}
                    />
                    {p.candidates.map((c) => (
                      <Chip
                        key={c.accountId}
                        label={`${c.name}${c.mask ? ` ··${c.mask}` : ''}`}
                        selected={pick?.accountId === c.accountId}
                        onPress={() =>
                          setPicks((all) => ({
                            ...all,
                            [p.providerAccountId]: {
                              accountId: c.accountId,
                              syncFrom: defaultSyncFrom(p, c.accountId, today),
                            },
                          }))
                        }
                        testID={`mapping-${p.providerAccountId}-${c.accountId}`}
                      />
                    ))}
                  </HStack>
                  {pick ? (
                    <VStack gap="xxs">
                      <TextField
                        label="Starts filling it on"
                        value={pick.syncFrom}
                        onChangeText={(syncFrom) =>
                          setPicks((all) => ({
                            ...all,
                            [p.providerAccountId]: { ...pick, syncFrom },
                          }))
                        }
                        placeholder="YYYY-MM-DD"
                        autoCapitalize="none"
                        autoCorrect={false}
                        testID={`mapping-${p.providerAccountId}-from`}
                      />
                      <Text variant="caption" tone="faint">
                        {`${provider} adds entries to "${accountName(pick.accountId)}" from this day on, as far back as it has them. Allow a few days for posting dates that differ between banks and apps. Older months can still come from a statement import.`}
                      </Text>
                    </VStack>
                  ) : null}
                </>
              )}
            </VStack>
          );
        })}
        {problems.map((m) => (
          <Text key={m} variant="caption" tone="pending" testID="mapping-problem">
            {m}
          </Text>
        ))}
        {error ? (
          <Text variant="caption" tone="danger" testID="mapping-error">
            {error}
          </Text>
        ) : null}
        {unsure ? (
          <Button
            label="Try again"
            loading={sending}
            onPress={() => void send(unsure)}
            testID="mapping-retry"
          />
        ) : nothingWaiting ? (
          <Button label="Go on to the sync" onPress={onDone} testID="mapping-skip" />
        ) : (
          <Button
            label={
              mappings.length > 0
                ? `Attach ${mappings.length} and sync`
                : open.length > 0
                  ? 'Keep them all new and sync'
                  : 'Continue and sync'
            }
            loading={sending}
            disabled={problems.length > 0 || loading}
            onPress={() => void send({ previewToken: preview.previewToken, mappings })}
            testID="mapping-confirm"
          />
        )}
      </VStack>
    </Card>
  );
}
