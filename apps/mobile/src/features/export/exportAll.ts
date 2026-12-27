import {
  todayLocal,
  type CurrencyCode,
  type FinanceDataset,
  type Order,
  type Pass,
} from '@manaclaude/shared';
import { strToU8, zipSync } from 'fflate';
import { BackendError, isSuperseded } from '../../data/backend/client';
import { canSaveToBackend, refreshDataset } from '../../data/backend/sync';
import { buildLookups } from '../../data/selectors';
import { getSettings } from '../../data/settingsStore';
import { getFinance } from '../../data/store';
import { listOrders } from '../orders/ordersApi';
import { listPasses } from '../passes/passesApi';
import { allDataFiles, type Extras } from './allData';
import type { MadeFile } from './saveFile';

/** A file with everything, and what couldn't be put in it. */
export interface AllData {
  file: MadeFile;
  /** "gift cards", "orders"; empty when it's all there. */
  missing: string[];
  /** The latest data couldn't be fetched, so it is what the app had. */
  stale: boolean;
}

async function allOrders(): Promise<Order[]> {
  const orders: Order[] = [];
  let cursor: string | null = null;
  do {
    const page = await listOrders(cursor);
    orders.push(...page.orders);
    cursor = page.nextCursor;
  } while (cursor);
  return orders;
}

/** A backend from before there was such a thing has none of it. */
async function read<T>(load: () => Promise<T[]>): Promise<T[] | null> {
  try {
    return await load();
  } catch (e) {
    if (isSuperseded(e)) throw e;
    return e instanceof BackendError && e.status === 404 ? [] : null;
  }
}

/** The PIN stays out, sealed as it is: without the recovery code nobody could read it anyway. */
function withoutPin({ sealedPin: _pin, ...pass }: Pass): Pass {
  return pass;
}

/** Everything, fetched again first, as one ZIP file. */
export async function makeAllData(
  currency: CurrencyCode,
  now: Date = new Date(),
): Promise<AllData> {
  const live = canSaveToBackend();
  const fresh = live && (await refreshDataset());
  const [passes, orders] = live ? await Promise.all([read(listPasses), read(allOrders)]) : [[], []];
  const missing = [
    ...(passes ? [] : ['gift cards and passes']),
    ...(orders ? [] : ['online orders']),
  ];
  // Let the button show that it's working before this takes the processor.
  await new Promise((done) => setTimeout(done, 50));
  const data: FinanceDataset = { ...getFinance(), settings: getSettings() };
  const extras: Extras = { passes: (passes ?? []).map(withoutPin), orders: orders ?? [] };
  const files = allDataFiles(
    data,
    extras,
    buildLookups(data, data.settings.moneyPolicies),
    currency,
    { at: now, sample: !live, missing },
  );
  return {
    file: {
      name: `passbook-${live ? '' : 'sample-'}${todayLocal(now)}.zip`,
      type: 'application/zip',
      content: zipSync(
        Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
        { mtime: now },
      ),
    },
    missing,
    stale: live && !fresh,
  };
}
