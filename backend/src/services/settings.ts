import { DEFAULT_SETTINGS, type MoneyPolicies, type Settings } from '@manaclaude/shared';
import { conflict } from '../util/errors';

const KEY = 'app';

const stored = (db: D1Database): Promise<string | null> =>
  db.prepare('SELECT value FROM settings WHERE key = ?').bind(KEY).first<string>('value');

/** Settings with defaults filled in, so new fields work on old databases. */
function read(value: string | null): Settings {
  const saved = value === null ? {} : (JSON.parse(value) as Partial<Settings>);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    moneyPolicies: { ...DEFAULT_SETTINGS.moneyPolicies, ...(saved.moneyPolicies ?? {}) },
  };
}

export async function getSettings(db: D1Database): Promise<Settings> {
  return read(await stored(db));
}

export type SettingsPatch = Partial<Omit<Settings, 'moneyPolicies'>> & {
  moneyPolicies?: Partial<MoneyPolicies>;
};

export const updateSettings = (db: D1Database, patch: SettingsPatch): Promise<Settings> =>
  changeSettings(db, (current) => ({
    ...current,
    ...patch,
    moneyPolicies: { ...current.moneyPolicies, ...(patch.moneyPolicies ?? {}) },
  }));

/**
 * Changes the settings as they are now. They are one stored value, so when
 * someone else saved meanwhile (an assistant can send two changes at once) the
 * change is made again on what is there then. Answering with the same object
 * writes nothing.
 */
export async function changeSettings(
  db: D1Database,
  recipe: (current: Settings) => Settings,
): Promise<Settings> {
  for (let tries = 0; tries < 5; tries += 1) {
    const value = await stored(db);
    const current = read(value);
    const next = recipe(current);
    if (next === current) return current;
    const write =
      value === null
        ? db
            .prepare(
              'INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO NOTHING',
            )
            .bind(KEY, JSON.stringify(next))
        : db
            .prepare('UPDATE settings SET value = ?2 WHERE key = ?1 AND value = ?3')
            .bind(KEY, JSON.stringify(next), value);
    if ((await write.run()).meta.changes > 0) return next;
  }
  throw conflict('The settings were changed at the same time. Try again.', 'settings_changed');
}
