import { formatMoney, formatShortDate, todayLocal } from '@manaclaude/shared';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../../design/components/Button';
import { errorText, isSuperseded } from '../../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../../data/backend/config';
import { scheduleRefresh } from '../../../data/backend/sync';
import { timeAgo } from '../../accounts/health';
import { refreshFailed, refreshRates, refreshText, usdInrStore } from '../../currency/fxApi';
import { SettingsRow } from '../SettingsRow';

/**
 * The rate from dollars to rupees that the backend has (GET /v1/fx/latest),
 * and a way to fetch a new one without waiting for the hourly job (POST
 * /v1/fx/refresh). Past rates that are missing are Status's to say.
 */
export function RateRow() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { value: latest, error } = usdInrStore.use();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ scope: string; text: string; failed: boolean } | null>(
    null,
  );
  const sending = useRef(false);

  useEffect(() => {
    if (ready) void usdInrStore.load();
  }, [ready, config.scope]);

  const refresh = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setResult(null);
    const { scope } = config;
    try {
      const r = await refreshRates();
      const failed = refreshFailed(r);
      // A rate that worked shows by itself; only what went wrong needs words.
      setResult(failed ? { scope, text: refreshText(r), failed } : null);
      if (r.openExchangeRates + r.frankfurter > 0) scheduleRefresh();
      void usdInrStore.load();
    } catch (e) {
      if (!isSuperseded(e)) setResult({ scope, text: errorText(e), failed: true });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  if (!ready) return null;
  const said = result?.scope === config.scope ? result.text : null;
  const published = latest?.asOf
    ? `Published ${formatShortDate(latest.asOf.slice(0, 10), todayLocal())}, ${timeAgo(latest.asOf)}`
    : (error ?? undefined);
  return (
    <SettingsRow
      id="rate"
      label={
        latest?.rate
          ? `1 USD = ${formatMoney(Math.round(latest.rate * 100), 'INR')}`
          : latest
            ? 'No rate from USD to INR yet'
            : 'USD to INR'
      }
      description={said ?? published}
      tone={said || (error && !latest) ? 'danger' : 'muted'}
      testID="rate-note"
      control={
        <Button
          label="Refresh"
          accessibilityLabel="Refresh the exchange rate"
          size="sm"
          variant="secondary"
          loading={busy}
          onPress={() => void refresh()}
          testID="fx-refresh"
        />
      }
    />
  );
}
