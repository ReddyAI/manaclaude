import {
  addDays,
  formatShortDate,
  type Connection,
  type WorkerStatusResponse,
} from '@manaclaude/shared';
import { timeAgo } from '../accounts/health';

/** What the Status screen says about each part, and whether it needs a look. */
export interface StatusLine {
  text: string;
  tone: 'muted' | 'pending';
}

/** The night jobs' steps (backend/src/nightly/index.ts), in plain words. */
const STEP: Record<string, string> = {
  clear_names: 'getting ready',
  merchant_names: 'merchant names',
  recurring_names: 'bill names',
  merchants: 'merchants',
  categorize: 'categories',
  index: 'matching',
  recurring: 'bills and subscriptions',
  alerts: 'alerts',
  recap_week: 'the weekly recap',
  recap_month: 'the monthly recap',
  clear_rows: 'cleaning up',
  clear_groups: 'cleaning up',
};

/** The night jobs start each night; a day with no progress after that means they are stuck. */
export function nightlyLine(status: WorkerStatusResponse): StatusLine {
  const { day, phase, running } = status.nightly;
  if (!day) return { text: 'The night jobs have not run yet.', tone: 'muted' };
  const today = status.now.slice(0, 10);
  const night = formatShortDate(day, today);
  if (day < addDays(today, -2))
    return {
      text: `The night jobs have not moved since the night of ${night}. Check the backend's logs in Cloudflare.`,
      tone: 'pending',
    };
  if (phase === 'done') return { text: `Finished for the night of ${night}.`, tone: 'muted' };
  const step = STEP[phase ?? ''] ?? phase ?? 'a step';
  return {
    text: running
      ? `Working on ${step} for the night of ${night}.`
      : `At ${step} for the night of ${night}; the next step runs within five minutes.`,
    tone: 'muted',
  };
}

/** Rates are fetched every hour; a few days without one means fetching stopped. */
export function ratesLine(status: WorkerStatusResponse): StatusLine {
  const { newestDate, asOf } = status.rates;
  if (!newestDate)
    return {
      text: 'No exchange rates yet. Settings, Display, Refresh fetches them now.',
      tone: 'pending',
    };
  const today = status.now.slice(0, 10);
  const when = `${formatShortDate(newestDate, today)}${asOf ? `, published ${timeAgo(asOf, Date.parse(status.now))}` : ''}`;
  if (newestDate < addDays(today, -4))
    return {
      text: `The newest exchange rate is from ${when}. Fetching may have stopped: Settings, Display, Refresh tries now.`,
      tone: 'pending',
    };
  return { text: `The newest exchange rate is from ${when}.`, tone: 'muted' };
}

/** The linked logins: how many work, how many need you, and the newest sync. */
export function connectionsLine(
  connections: readonly Pick<Connection, 'status' | 'lastSuccessfulSyncAt'>[],
  now: number = Date.now(),
): StatusLine {
  if (connections.length === 0) return { text: 'Nothing is linked yet.', tone: 'muted' };
  const count = (s: Connection['status']) => connections.filter((c) => c.status === s).length;
  const parts = [
    `${count('healthy') + count('syncing')} working`,
    count('needs_repair') ? `${count('needs_repair')} need repair` : '',
    count('error') ? `${count('error')} with an error` : '',
    count('disconnected') ? `${count('disconnected')} disconnected` : '',
  ].filter(Boolean);
  const newest = connections
    .map((c) => c.lastSuccessfulSyncAt)
    .filter((t): t is string => t !== null)
    .sort()
    .pop();
  const linked = `${connections.length} ${connections.length === 1 ? 'login' : 'logins'} linked: ${parts.join(', ')}.`;
  return {
    text: `${linked} ${newest ? `Newest sync ${timeAgo(newest, now)}.` : 'None has synced yet.'}`,
    tone: parts.length > 1 ? 'pending' : 'muted',
  };
}

/** A backup runs every Sunday. The Worker raises its alert after as many days (services/backups.ts). */
const DAYS_WITHOUT_BACKUP = 10;

/** When the newest backup was made. A backend from before weekly backups doesn't say. */
export function backupLine({ backup, now }: WorkerStatusResponse): StatusLine {
  if (backup === undefined)
    return {
      text: 'Your backend needs an update first. Then your data is backed up every Sunday, and this says when.',
      tone: 'muted',
    };
  if (!backup) return { text: 'No backup is known yet. One runs every Sunday.', tone: 'pending' };
  const [today, day] = [now.slice(0, 10), backup.at.slice(0, 10)];
  const last = `Your data was last backed up on ${formatShortDate(day, today)}, ${timeAgo(backup.at, Date.parse(now))}.`;
  return day > addDays(today, -DAYS_WITHOUT_BACKUP)
    ? { text: `${last} It is on GitHub, encrypted, for 90 days.`, tone: 'muted' }
    : {
        text: `${last} It should happen every Sunday. On GitHub open Actions, then "Back up production (encrypted)", and see why the last run stopped.`,
        tone: 'pending',
      };
}
