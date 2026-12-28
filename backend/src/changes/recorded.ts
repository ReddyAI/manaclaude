import { PERSON_TAG_PREFIX, type ChangeKind } from '@manaclaude/shared';
import { snake, type ColumnType, type TableSpec } from '../db/table';
import {
  accountsTable,
  budgetsTable,
  categoriesTable,
  categoryGroupsTable,
  connectionsTable,
  goalsTable,
  merchantsTable,
  moneyBackTable,
  passesTable,
  recurringTable,
  rulesTable,
  tagsTable,
  transactionsTable,
  transferLinksTable,
} from '../db/tables';

/**
 * What the record of changes keeps (services: changes/record.ts). Triggers in the
 * database write it, so a row about a change is saved with the change or not at
 * all, whichever part of the Worker made it.
 *
 * After adding a column to one of these tables, name it here and make its triggers
 * again in the new migration: backend/test/changes.test.ts prints them.
 */

type Row = 'new' | 'old';

export interface Recorded {
  table: string;
  kind: ChangeKind;
  /** SQL for the kind, where one table holds two. */
  kindOf?: (row: Row) => string;
  /** SQL for what to call it in the list. */
  title: (row: Row) => string;
  /** Field name to how its column is read again. */
  fields: Record<string, ColumnType>;
  /** Never written down: only that there is one, and whether it became another. */
  secret?: readonly string[];
  /** Not worth a row by themselves; next to another change they are kept too. */
  quiet?: readonly string[];
  /** Only written down when it comes and goes. */
  noUpdates?: boolean;
  /** Made by the app itself, along with something that is written down. */
  noInserts?: boolean;
}

/** Fields nobody undoes: they change with every save. */
const CLOCKS = ['id', 'createdAt', 'updatedAt'];

function from<T>(
  spec: TableSpec<T>,
  rest: Omit<Recorded, 'table' | 'fields'> & {
    more?: Record<string, ColumnType>;
    only?: readonly (keyof T & string)[];
  },
): Recorded {
  const { more = {}, only, ...recorded } = rest;
  const columns = Object.entries(spec.columns) as [string, ColumnType][];
  return {
    ...recorded,
    table: spec.name,
    fields: {
      ...Object.fromEntries(
        columns.filter(([f]) => (only ? only.includes(f as never) : !CLOCKS.includes(f))),
      ),
      ...more,
    },
  };
}

const name = (row: Row) => `${row}.name`;
const nameOf = (table: string, id: string) => `(SELECT name FROM ${table} WHERE id = ${id})`;

export const RECORDED: readonly Recorded[] = [
  from(transactionsTable, {
    kind: 'transaction',
    title: name,
    more: { kindBeforeConfirmation: 'text' },
  }),
  from(accountsTable, {
    kind: 'account',
    title: name,
    more: { bankSyncFrom: 'text' },
    quiet: ['balanceAsOf'],
  }),
  from(transferLinksTable, {
    kind: 'transfer',
    title: (r) => nameOf('transactions', `${r}.out_transaction_id`),
  }),
  from(moneyBackTable, {
    kind: 'money_back',
    title: (r) => nameOf('transactions', `coalesce(${r}.purchase_id, ${r}.credit_id)`),
  }),
  from(categoriesTable, { kind: 'category', title: name, quiet: ['order'] }),
  from(categoryGroupsTable, { kind: 'category_group', title: name, quiet: ['order'] }),
  from(tagsTable, {
    kind: 'tag',
    kindOf: (r) => `iif(${r}.id GLOB '${PERSON_TAG_PREFIX}*', 'person', 'tag')`,
    title: name,
  }),
  from(merchantsTable, { kind: 'merchant', title: name, quiet: ['aliases'], noInserts: true }),
  from(rulesTable, { kind: 'rule', title: name }),
  from(budgetsTable, {
    kind: 'budget',
    title: (r) => `coalesce(${nameOf('categories', `${r}.category_id`)}, '') || ' ' || ${r}.month`,
  }),
  from(goalsTable, { kind: 'goal', title: name }),
  from(recurringTable, { kind: 'bill', title: name }),
  from(passesTable, {
    kind: 'pass',
    title: name,
    // A PIN or a card's number is easily typed into its notes.
    secret: ['code', 'sealedPin', 'notes'],
  }),
  from(connectionsTable, {
    kind: 'connection',
    title: (r) => `coalesce(${r}.institution_name, ${r}.connector_id)`,
    only: ['connectorId', 'institutionName'],
    noUpdates: true,
  }),
];

/** The settings are one stored value; each of its fields is written down by its own name. */
const SETTINGS_KEY = 'app';

const column = (field: string) => `"${snake(field)}"`;

/** Names with their values at a time, well under the 127 arguments D1 takes for one function. */
const PER_OBJECT = 15;

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

/**
 * Who is at it was noted by the statement before, in the same batch. An older note
 * is somebody else's: then the change came from outside the Worker.
 */
export const CONTEXT = `(SELECT 1) LEFT JOIN change_context c ON c.id = 1
    AND c.at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')`;

function insert(
  what: string,
  row: Row,
  r: Pick<Recorded, 'kind' | 'kindOf' | 'title'>,
  id: string,
) {
  const kind = r.kindOf?.(row) ?? `'${r.kind}'`;
  return (fields: string, where = '') => `INSERT INTO change_log
    (at, request, who, by_name, what, kind, item, title, fields, detail)
  SELECT ${NOW}, c.request, coalesce(c.who, 'outside'), c.by_name, '${what}', ${kind}, ${id}, ${r.title(row)},
    ${fields},
    nullif(json_patch(coalesce(c.detail, '{}'),
      coalesce((SELECT value FROM json_each(c.about) WHERE key = ${id}), '{}')), '{}')
  FROM ${CONTEXT}
  WHERE instr(coalesce(c.skip, ''), '${what}') = 0${where};`;
}

/** The value of a field as it may be written down. */
function shown(r: Recorded, field: string, row: Row): string {
  const value = `${row}.${column(field)}`;
  if (!r.secret?.includes(field)) return value;
  if (row === 'old') return `iif(${value} IS NULL, NULL, 'set')`;
  return `iif(${value} IS NULL, NULL, iif(old.${column(field)} IS NULL OR old.${column(field)} IS ${value}, 'set', 'another'))`;
}
/** The same for a row that has no other side. */
function alone(r: Recorded, field: string, row: Row): string {
  const value = `${row}.${column(field)}`;
  return r.secret?.includes(field) ? `iif(${value} IS NULL, NULL, 'set')` : value;
}

const object = (fields: readonly string[], value: (field: string) => string) =>
  `json_object(${fields.map((f) => `'${f}', ${value(f)}`).join(', ')})`;

/** An amount says nothing without its currency, so a changed one takes that along. */
function besideAmount(r: Recorded): string {
  if (!r.fields.currency) return '';
  const amounts = Object.keys(r.fields).filter((f) => r.fields[f] === 'int');
  return ` OR (key = 'currency' AND (${changedAny(amounts)}))`;
}
const changedAny = (fields: readonly string[], or = ' OR ') =>
  fields.map((f) => `old.${column(f)} IS NOT new.${column(f)}`).join(or);

/** Name, drop and definition of each trigger of one table. */
function triggersOf(r: Recorded): { name: string; sql: string }[] {
  const fields = Object.keys(r.fields);
  const parts = chunks(fields, PER_OBJECT);
  const one = (row: Row) =>
    `(SELECT json_group_object(key, ${
      row === 'new' ? 'json_array(NULL, value)' : 'json_array(value, NULL)'
    }) FROM (${parts
      .map((p) => `SELECT key, value FROM json_each(${object(p, (f) => alone(r, f, row))})`)
      .join('\n      UNION ALL ')}) WHERE value IS NOT NULL)`;
  const both = `(SELECT json_group_object(key, json_array(was, now)) FROM (${parts
    .map(
      (p) => `SELECT b.key AS key, b.value AS was, a.value AS now
        FROM json_each(${object(p, (f) => shown(r, f, 'old'))}) b
        JOIN json_each(${object(p, (f) => shown(r, f, 'new'))}) a ON a.key = b.key`,
    )
    .join('\n      UNION ALL ')}) WHERE was IS NOT now${besideAmount(r)})`;
  const counts = fields.filter((f) => !r.quiet?.includes(f));
  const trigger = (op: string, when: string, body: string) => ({
    name: `change_log_${r.table}_${op.toLowerCase()}`,
    sql: `CREATE TRIGGER change_log_${r.table}_${op.toLowerCase()} AFTER ${op} ON ${r.table}${when}
BEGIN
  ${body}
END`,
  });
  return [
    ...(r.noInserts
      ? []
      : [trigger('INSERT', '', insert('added', 'new', r, 'new.id')(one('new')))]),
    ...(r.noUpdates
      ? []
      : [
          trigger(
            'UPDATE',
            `\nWHEN ${changedAny(counts, '\n  OR ')}`,
            insert('changed', 'new', r, 'new.id')(both),
          ),
        ]),
    trigger('DELETE', '', insert('deleted', 'old', r, 'old.id')(one('old'))),
  ];
}

const settings = { kind: 'settings', title: () => 'NULL' } as const;
const SETTINGS_TRIGGERS = [
  {
    name: 'change_log_settings_insert',
    sql: `CREATE TRIGGER change_log_settings_insert AFTER INSERT ON settings
WHEN new.key = '${SETTINGS_KEY}'
BEGIN
  ${insert(
    'changed',
    'new',
    settings,
    `'${SETTINGS_KEY}'`,
  )('(SELECT json_group_object(key, json_array(NULL, value)) FROM json_each(new.value))')}
END`,
  },
  {
    name: 'change_log_settings_update',
    sql: `CREATE TRIGGER change_log_settings_update AFTER UPDATE ON settings
WHEN new.key = '${SETTINGS_KEY}' AND old.value IS NOT new.value
BEGIN
  ${insert(
    'changed',
    'new',
    settings,
    `'${SETTINGS_KEY}'`,
  )(
    `(SELECT json_group_object(key, json_array(was, now)) FROM (
      SELECT a.key AS key, b.value AS was, a.value AS now
        FROM json_each(new.value) a LEFT JOIN json_each(old.value) b ON b.key = a.key
      UNION ALL SELECT b.key, b.value, NULL FROM json_each(old.value) b
        WHERE b.key NOT IN (SELECT key FROM json_each(new.value))) WHERE was IS NOT now)`,
  )}
END`,
  },
];

export const CHANGE_TRIGGERS: readonly { name: string; sql: string }[] = [
  ...RECORDED.flatMap(triggersOf),
  ...SETTINGS_TRIGGERS,
];

const FIELDS = new Map<string, Recorded['fields']>(
  RECORDED.flatMap((r) =>
    [r.kind, ...(r.kind === 'tag' ? ['person'] : [])].map((kind) => [kind, r.fields] as const),
  ),
);

/** A value as the app knows it: yes and no were kept as 1 and 0, and lists as text. */
export function fieldValue(kind: string, field: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  const type = FIELDS.get(kind)?.[field];
  if (type === 'bool') return value === 1 || value === true;
  if ((type === 'json' || kind === 'settings') && typeof value === 'string' && /^[[{]/.test(value))
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  return value;
}
