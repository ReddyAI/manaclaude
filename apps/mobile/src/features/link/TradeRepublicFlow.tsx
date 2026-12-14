import type { TradeRepublicStartResponse } from '@manaclaude/shared';
import { useRef, useState } from 'react';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { TextField } from '../../design/components/Controls';
import { VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { BackendError, errorText } from '../../data/backend/client';
import { linkApi } from './linkApi';
import type { FlowProps } from './types';

/** Digits with an optional leading +, spaces allowed: the Worker keeps only + and digits. */
const PHONE = /^\+?[\d\s()-]{8,25}$/;

/**
 * Trade Republic (experimental): the phone number and 4-digit PIN of the
 * account, then the 4-digit code Trade Republic sends to its app or by text.
 * The PIN goes to Trade Republic once and is never kept, here or on the
 * Worker; only the session it opens is saved, encrypted. Trade Republic ends
 * that session every few weeks, and Repair brings you back here.
 */
export function TradeRepublicFlow({ connectionId, onLinked }: FlowProps) {
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [started, setStarted] = useState<TradeRepublicStartResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);

  const phoneOk = PHONE.test(phone.trim()) && phone.trim().startsWith('+');
  const pinOk = /^\d{4}$/.test(pin);

  const start = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await linkApi.tradeRepublicStart({
        phoneNumber: phone.trim(),
        pin,
        connectionId,
      });
      setStarted(res);
    } catch (e) {
      setError(errorText(e));
    } finally {
      // The PIN is not needed again: clear it whatever happened.
      setPin('');
      sending.current = false;
      setBusy(false);
    }
  };

  const send = async () => {
    if (!started || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const done = await linkApi.tradeRepublicCode(started.linkId, code.trim());
      onLinked(done.connectionIds, done.repaired);
    } catch (e) {
      setCode('');
      if (e instanceof BackendError && e.status === 404) {
        setStarted(null);
        setError('This sign-in has expired. Enter your PIN again for a new code.');
      } else setError(errorText(e));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Card>
      <VStack gap="md">
        <Text variant="body" testID="tr-help">
          Trade Republic has no public API, so this signs in the way its web app does and may stop
          working when Trade Republic changes it. Holdings, cash and the cash history are read;
          Trade Republic asks you to sign in again every few weeks.
        </Text>
        {!started ? (
          <>
            <TextField
              label="Phone number with country code"
              value={phone}
              onChangeText={(t) => {
                setPhone(t);
                setError(null);
              }}
              placeholder="+49 151 23456789"
              keyboardType="phone-pad"
              autoComplete="tel"
              error={
                phone.trim() && !phone.trim().startsWith('+')
                  ? 'Start with + and the country code.'
                  : undefined
              }
              testID="tr-phone"
            />
            <TextField
              label="PIN"
              value={pin}
              onChangeText={(t) => setPin(t.replace(/\D/g, '').slice(0, 4))}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={4}
              autoComplete="off"
              testID="tr-pin"
            />
            <Text variant="caption" tone="muted">
              Your 4-digit Trade Republic PIN is sent to Trade Republic once to ask for a code. It
              is never saved.
            </Text>
          </>
        ) : (
          <>
            <Text variant="body" testID="tr-code-help">
              {started.channel === 'sms'
                ? 'Trade Republic sent a 4-digit code by text message. Enter it here.'
                : 'Trade Republic sent a 4-digit code to its app. Open the Trade Republic app and enter the code here.'}
            </Text>
            <TextField
              label="Code"
              value={code}
              onChangeText={(t) => {
                setCode(t.replace(/\s/g, '').slice(0, 8));
                setError(null);
              }}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              maxLength={8}
              testID="tr-code"
            />
          </>
        )}
        {error ? (
          <Text variant="caption" tone="danger" testID="link-error">
            {error}
          </Text>
        ) : null}
        {!started ? (
          <Button
            label="Send me a code"
            loading={busy}
            disabled={!phoneOk || !pinOk}
            onPress={start}
            testID="tr-start"
          />
        ) : (
          <VStack gap="xs">
            <Button
              label="Sign in"
              loading={busy}
              disabled={code.trim().length < 4}
              onPress={send}
              testID="tr-send"
            />
            <Button
              label="Start again"
              variant="secondary"
              disabled={busy}
              onPress={() => {
                setStarted(null);
                setCode('');
                setError(null);
              }}
              testID="tr-restart"
            />
          </VStack>
        )}
      </VStack>
    </Card>
  );
}
