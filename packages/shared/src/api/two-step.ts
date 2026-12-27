import type { Id, IsoDateTime } from '../model/common';

/**
 * Two-step sign-in: once it is on, the backend's address and token only connect
 * a phone or browser, and only together with a code from an authenticator app.
 * Each one then has a token of its own, which nobody else ever sees.
 */

/** A phone or browser that connected with a code. */
export interface Device {
  id: Id;
  /** "Pixel 9", "Chrome on Windows": what it called itself. */
  name: string;
  connectedAt: IsoDateTime;
  lastUsedAt: IsoDateTime;
  /** The one that asked. */
  current: boolean;
}

/** GET /v1/two-step, and the answer to every change. An older Worker answers 404. */
export interface TwoStepStatus {
  on: boolean;
  since: IsoDateTime | null;
  /** Backup codes nobody has used yet. */
  backupCodesLeft: number;
  /** The one used last comes first. */
  devices: Device[];
}

/** POST /v1/two-step/setup: nothing changes until POST /v1/two-step/on has a right code. */
export interface TwoStepSetup {
  /** The key to type into an authenticator app, in base32. */
  key: string;
  /** The same as an otpauth:// address: what the QR code holds. */
  uri: string;
}

/** POST /v1/two-step/on */
export interface TwoStepOnRequest {
  /** The six digits the authenticator app shows for the new key. */
  code: string;
  deviceName: string;
}

export interface TwoStepOnResponse {
  /** This device's own token. From now on the API token alone opens nothing. */
  token: string;
  /** Shown this once; the backend keeps only their hashes. */
  backupCodes: string[];
  status: TwoStepStatus;
}

/** POST /v1/two-step/connect, the one call the API token is still good for. */
export interface ConnectDeviceRequest {
  /** Six digits, or a backup code. */
  code: string;
  deviceName: string;
}

export interface ConnectDeviceResponse {
  token: string;
}

/** POST /v1/two-step/off and POST /v1/two-step/backup-codes */
export interface TwoStepCodeRequest {
  code: string;
}

export interface BackupCodesResponse {
  /** Ten new ones. The earlier ones stop working. */
  backupCodes: string[];
  status: TwoStepStatus;
}
