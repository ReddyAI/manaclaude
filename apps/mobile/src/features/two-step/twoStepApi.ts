import type {
  BackupCodesResponse,
  ConnectDeviceResponse,
  TwoStepOnResponse,
  TwoStepSetup,
  TwoStepStatus,
} from '@manaclaude/shared';
import { api, BackendError } from '../../data/backend/client';
import { getBackendConfig, setDeviceToken } from '../../data/backend/config';
import { createScopedStore } from '../../data/backend/scopedStore';
import { deviceName } from './deviceName';

/**
 * Two-step sign-in on the backend (backend/src/services/two-step.ts): whether it
 * is on, the devices that are connected, and the calls that change it. A backend
 * from before it answers 404: that is 'old'.
 */
export const twoStep = createScopedStore<TwoStepStatus | 'old'>(async () => {
  try {
    return await api<TwoStepStatus>('GET', '/v1/two-step');
  } catch (e) {
    if (e instanceof BackendError && e.status === 404) return 'old';
    throw e;
  }
});

/** A new key for the authenticator app. Nothing changes before turnOn(). */
export const startSetup = () => api<TwoStepSetup>('POST', '/v1/two-step/setup');

/** Turns it on with the first code, and gives the backup codes. */
export async function turnOn(code: string): Promise<string[]> {
  const { backupCodes } = await twoStep.mutate(
    async () => {
      const on = await api<TwoStepOnResponse>('POST', '/v1/two-step/on', {
        code,
        deviceName: deviceName(),
      });
      // Before anything else is asked: the API token opens nothing any more.
      await setDeviceToken(on.token);
      return on;
    },
    (_, on) => on.status,
  );
  return backupCodes;
}

export async function turnOff(code: string): Promise<void> {
  await twoStep.mutate(
    async () => {
      const off = await api<TwoStepStatus>('POST', '/v1/two-step/off', { code });
      await setDeviceToken(null);
      return off;
    },
    (_, off) => off,
  );
}

export async function newBackupCodes(code: string): Promise<string[]> {
  const { backupCodes } = await twoStep.mutate(
    () => api<BackupCodesResponse>('POST', '/v1/two-step/backup-codes', { code }),
    (_, fresh) => fresh.status,
  );
  return backupCodes;
}

export async function signOutDevice(id: string): Promise<void> {
  await twoStep.mutate(
    () => api<TwoStepStatus>('DELETE', `/v1/two-step/devices/${encodeURIComponent(id)}`),
    (_, left) => left,
  );
}

/** Connects this device with a code; gives the token it uses from now on. */
export async function connectWithCode(url: string, token: string, code: string): Promise<string> {
  const connected = await api<ConnectDeviceResponse>(
    'POST',
    '/v1/two-step/connect',
    { code, deviceName: deviceName() },
    { url, token },
  );
  return connected.token;
}

/** Takes this device off the list when its token is forgotten. Nobody waits for it. */
export function signOutHere(): void {
  const { url, deviceToken } = getBackendConfig();
  if (!deviceToken) return;
  api('DELETE', '/v1/two-step/devices/this', undefined, { url, token: deviceToken }).catch(
    () => {},
  );
}
