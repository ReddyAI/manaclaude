import { planRepair } from '@manaclaude/connectors/health';
import { getConnector } from '@manaclaude/connectors/registry';
import { useLocalSearchParams } from 'expo-router';
import { useState, type ComponentType } from 'react';
import { Card } from '../../design/components/Card';
import { Switch } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { Private } from '../../design/components/Private';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useFinance } from '../../data/store';
import { AccountMappingStep } from './AccountMappingStep';
import { BrowserFlow } from './BrowserFlow';
import { EnableBankingFlow } from './EnableBankingFlow';
import { KeysFlow } from './KeysFlow';
import { OnchainFlow } from './OnchainFlow';
import { PlaidFlow } from './PlaidFlow';
import { PropertyFlow } from './PropertyFlow';
import { SimplefinFlow } from './SimplefinFlow';
import { SophtronFlow } from './SophtronFlow';
import { SyncStep } from './SyncStep';
import { TradeRepublicFlow } from './TradeRepublicFlow';
import type { FlowProps } from './types';

const FLOWS: Record<string, ComponentType<FlowProps>> = {
  sophtron: SophtronFlow,
  simplefin: SimplefinFlow,
  plaid: PlaidFlow,
  snaptrade: BrowserFlow,
  zerodha_kite: BrowserFlow,
  coinbase: KeysFlow,
  wazirx: KeysFlow,
  kraken: KeysFlow,
  binance: KeysFlow,
  coinstats: KeysFlow,
  wise: KeysFlow,
  ibkr_flex: KeysFlow,
  lunch_flow: KeysFlow,
  trading212: KeysFlow,
  questrade: KeysFlow,
  indexa: KeysFlow,
  coinspot: KeysFlow,
  akahu: KeysFlow,
  up: KeysFlow,
  redbark: KeysFlow,
  monobank: KeysFlow,
  fio: KeysFlow,
  onchain: OnchainFlow,
  enable_banking: EnableBankingFlow,
  trade_republic: TradeRepublicFlow,
  rentcast: PropertyFlow,
  realie: PropertyFlow,
};

/** Logins that can be attached to accounts you already have (Codex's #56). */
const CAN_ATTACH = new Set(['simplefin', 'sophtron']);
const BANK_TYPES = new Set(['checking', 'savings', 'credit_card', 'loan', 'mortgage']);

/**
 * Link one connector, or repair one connection (?connectionId=...), then fetch
 * its data. `?review=1` with a connectionId goes straight to choosing which of
 * your accounts that login fills (a review left waiting earlier).
 */
export function ConnectorLinkScreen({
  connector: connectorProp,
  connectionId: connectionProp,
  review: reviewProp,
}: { connector?: string; connectionId?: string; review?: boolean } = {}) {
  const params = useLocalSearchParams<{
    connector?: string;
    connectionId?: string;
    review?: string;
  }>();
  const connector = connectorProp ?? params.connector ?? '';
  const connectionId = connectionProp ?? params.connectionId ?? undefined;
  const resume = Boolean(connectionId) && (reviewProp ?? params.review === '1');
  const def = getConnector(connector);
  const data = useFinance();
  const config = useBackendConfig();
  // Default on when you have bank accounts kept by hand or from a file that a login could fill.
  const [attach, setAttach] = useState(() =>
    data.accounts.some((a) => !a.hidden && a.connectionId === null && BANK_TYPES.has(a.type)),
  );
  const canAttach = CAN_ATTACH.has(connector);
  const [linked, setLinked] = useState<{ ids: string[]; repaired: boolean } | null>(
    resume && connectionId ? { ids: [connectionId], repaired: false } : null,
  );
  // Connections whose accounts still need your choice, first one on screen.
  const [reviewing, setReviewing] = useState<string[]>(
    resume && connectionId ? [connectionId] : [],
  );
  const connection = connectionId ? data.connections.find((c) => c.id === connectionId) : undefined;
  const plan = connection && def ? planRepair(connection, def) : null;
  const Flow = FLOWS[connector];
  const title = def ? `${connectionId ? 'Repair' : 'Link'} ${def.name}` : 'Link';

  return (
    <Screen title={title} back="/link" width="narrow" testID={`screen-link-${connector}`}>
      <Private>
        {!Flow || !def || def.availability === 'unavailable' ? (
          <Card>
            <EmptyState
              icon="lock"
              title="Not available"
              message={def?.reason ?? 'This connector cannot be linked from the app.'}
            />
          </Card>
        ) : !isBackendReady(config) ? (
          <NeedsBackend why="Logins are kept and synced by your backend." />
        ) : linked && reviewing.length > 0 ? (
          <AccountMappingStep
            key={reviewing[0]}
            connectionId={reviewing[0]!}
            connectorId={connector}
            onDone={() => setReviewing((r) => r.slice(1))}
          />
        ) : linked ? (
          <SyncStep connectionIds={linked.ids} repaired={linked.repaired} />
        ) : (
          <>
            {plan ? (
              <Card tone="sunken">
                <Text variant="body">{`${connection?.institutionName}: ${plan.instructions}`}</Text>
              </Card>
            ) : null}
            {canAttach ? (
              <Card tone="sunken">
                <HStack gap="sm" align="center" justify="space-between">
                  <VStack gap="xxs" flex={1}>
                    <Text variant="body">Attach to accounts I already have</Text>
                    <Text variant="caption" tone="faint">
                      {attach
                        ? 'After you sign in, choose which of your accounts each bank account fills, and from which day. Nothing syncs until you do.'
                        : 'Off: every bank account of this login becomes a new account.'}
                    </Text>
                  </VStack>
                  <Switch
                    value={attach}
                    onValueChange={setAttach}
                    accessibilityLabel="Attach to accounts I already have"
                    testID="link-attach"
                  />
                </HStack>
              </Card>
            ) : null}
            <Flow
              connector={connector}
              connectionId={connectionId}
              reviewAccounts={canAttach && attach}
              onLinked={(ids, repaired) => {
                if (canAttach && attach) setReviewing(ids);
                setLinked({ ids, repaired });
              }}
            />
          </>
        )}
      </Private>
    </Screen>
  );
}
