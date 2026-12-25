import type { ImportPreview, ImportPreviewRow, ImportRecord } from '@manaclaude/shared';

/** Invented preview data for the import tests. Nothing here comes from a real file. */
export function row(line: number, patch: Partial<ImportPreviewRow> = {}): ImportPreviewRow {
  return {
    line,
    date: '2026-10-03',
    amount: -1_250_00,
    currency: 'INR',
    rawName: `Row ${line}`,
    notes: null,
    categoryName: null,
    externalId: null,
    accountName: null,
    tags: [],
    splits: [],
    transferHint: false,
    kindHint: null,
    pending: false,
    accountId: 'acc_nre',
    fingerprint: `f${line}`,
    occurrence: 1,
    categoryId: null,
    decision: 'new',
    matchedTransactionId: null,
    ...patch,
  };
}

export function makePreview(patch: Partial<ImportPreview> = {}): ImportPreview {
  const rows = patch.rows ?? [row(2)];
  return {
    importId: 'imp_1',
    format: 'csv',
    status: 'preview',
    fileName: 'statement.csv',
    accountId: null,
    accountsToCreate: [],
    errors: [],
    warnings: [],
    counts: {
      total: rows.length,
      new: rows.filter((r) => r.decision === 'new').length,
      alreadyImported: rows.filter((r) => r.decision === 'already_imported').length,
      existing: 0,
      needsAccount: rows.filter((r) => r.decision === 'needs_account').length,
    },
    csv: null,
    mapping: null,
    statementCheck: null,
    periodStart: null,
    periodEnd: null,
    duplicateCandidates: [],
    dateRange: { from: null, to: null, excluded: 0 },
    requiresDateConfirmation: false,
    ...patch,
    rows,
  };
}

/** A Monefy-style preview: two accounts in the file, neither known yet. */
export function monefyPreview(patch: Partial<ImportPreview> = {}): ImportPreview {
  const pocket = { accountName: 'Pocket', accountId: null, decision: 'needs_account' as const };
  const travel = { accountName: 'Travel', accountId: null, decision: 'needs_account' as const };
  return makePreview({
    sourceFormat: 'monefy',
    fileName: 'history.csv',
    rows: [
      row(2, {
        ...pocket,
        currency: 'USD',
        amount: -14_25,
        date: '2025-10-23',
        rawName: 'Paint, paper',
        categoryName: 'Hobbies',
        externalId: 'monefy:a',
      }),
      row(3, {
        ...pocket,
        currency: 'USD',
        amount: -14_25,
        date: '2025-10-23',
        rawName: 'Paint, paper',
        categoryName: 'Hobbies',
        externalId: 'monefy:b',
      }),
      row(4, {
        ...travel,
        currency: 'INR',
        amount: -270_00,
        date: '2025-10-24',
        rawName: 'Book',
        categoryName: 'Books',
        externalId: 'monefy:c',
      }),
      row(5, {
        ...pocket,
        currency: 'USD',
        amount: 125_50,
        date: '2025-10-25',
        rawName: 'Project fee',
        categoryName: 'Freelance',
        externalId: 'monefy:d',
      }),
    ],
    accountsToCreate: [
      {
        name: 'Pocket',
        type: 'other_asset',
        currency: 'USD',
        mask: null,
        balance: null,
        balanceDate: null,
      },
      {
        name: 'Travel',
        type: 'other_asset',
        currency: 'INR',
        mask: null,
        balance: null,
        balanceDate: null,
      },
    ],
    ...patch,
  });
}

/**
 * A Venmo preview: one payment the bank lists already, one paid from the
 * balance, one a card made whose own line isn't here yet, and a transfer.
 */
export function venmoPreview(patch: Partial<ImportPreview> = {}): ImportPreview {
  const venmo = {
    accountName: 'Venmo',
    accountId: null,
    currency: 'USD',
    decision: 'needs_account' as const,
    fingerprint: null,
  };
  return makePreview({
    sourceFormat: 'venmo',
    fileName: 'VenmoStatement_October_2026.csv',
    rows: [
      row(4, {
        ...venmo,
        amount: -23_40,
        rawName: 'Venmo to Priya Nair',
        name: 'Priya Nair',
        notes: 'Pizza night',
        externalId: 'venmo:1',
        paidWith: 'Sample Bank Checking',
        decision: 'existing',
        matchedTransactionId: 'txn_bank',
        bankLine: { accountId: 'acc_checking', name: 'VENMO PAYMENT 1029384', date: '2026-10-05' },
      }),
      row(5, {
        ...venmo,
        amount: -4_00,
        rawName: 'Venmo to Dev Rao',
        name: 'Dev Rao',
        notes: 'Coffee',
        externalId: 'venmo:2',
      }),
      row(6, {
        ...venmo,
        amount: -60_00,
        rawName: 'Venmo to Kiran Shah',
        name: 'Kiran Shah',
        externalId: 'venmo:3',
        paidWith: 'Sample Card',
        also: [
          {
            part: 'bank',
            amount: 60_00,
            rawName: 'Venmo Transfer from Sample Card',
            name: 'Transfer from Sample Card',
            categoryName: null,
            kindHint: 'transfer',
          },
        ],
      }),
      row(7, {
        ...venmo,
        amount: -19_65,
        rawName: 'Venmo Instant Transfer to your bank',
        name: 'Transfer to your bank',
        externalId: 'venmo:4',
        transferHint: true,
        kindHint: 'transfer',
        also: [
          {
            part: 'fee',
            amount: -35,
            rawName: 'Venmo fee',
            name: 'Venmo fee',
            categoryName: 'Fees',
            kindHint: null,
          },
        ],
      }),
    ],
    accountsToCreate: [
      {
        name: 'Venmo',
        type: 'checking',
        currency: 'USD',
        mask: null,
        balance: 26_00,
        balanceDate: '2026-10-28',
      },
    ],
    statementCheck: {
      openingBalance: 50_00,
      closingBalance: 26_00,
      computedClosing: 26_00,
      balances: true,
    },
    ...patch,
  });
}

export function record(patch: Partial<ImportRecord> = {}): ImportRecord {
  return {
    id: 'imp_1',
    format: 'csv',
    status: 'committed',
    accountId: null,
    fileName: 'statement.csv',
    contentType: 'text/csv',
    size: 120,
    sha256: 'x',
    r2Key: 'vault/2026-11/imp_1/statement.csv',
    rowsTotal: 1,
    rowsAdded: 1,
    rowsMatched: 0,
    rowsSkipped: 0,
    error: null,
    periodStart: null,
    periodEnd: null,
    createdAt: '2026-11-05T12:00:00.000Z',
    updatedAt: '2026-11-05T12:00:00.000Z',
    committedAt: '2026-11-05T12:00:00.000Z',
    ...patch,
  };
}
