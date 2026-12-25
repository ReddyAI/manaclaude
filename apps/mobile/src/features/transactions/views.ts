import { SETTINGS_LIMITS, type SavedView, type TransactionFilter } from '@manaclaude/shared';
import { getSettings, updateSettings } from '../../data/settingsStore';
import { newId } from './actions';
import { setParts } from './filters';

/** Longest name of a saved view; it has to fit a chip. */
export const VIEW_NAME_MAX = 40;

/**
 * Saved views: named filters above the Transactions list. They are a setting,
 * so with a backend they are on every device.
 */

const views = () => getSettings().savedViews ?? [];

/** Why a view can't be saved under this name, or null when it can. */
export function viewNameProblem(name: string, id?: string): string | null {
  const wanted = name.trim();
  if (!wanted) return 'Type a name.';
  if (views().some((v) => v.id !== id && v.name.toLowerCase() === wanted.toLowerCase()))
    return 'You already have a view with this name.';
  if (!id && views().length >= SETTINGS_LIMITS.savedViews)
    return `There is room for ${SETTINGS_LIMITS.savedViews} views. Delete one first.`;
  return null;
}

export function addView(name: string, filter: TransactionFilter): SavedView {
  const view: SavedView = {
    id: newId('view'),
    name: name.trim().slice(0, VIEW_NAME_MAX),
    filter: setParts(filter),
  };
  updateSettings({ savedViews: [...views(), view] });
  return view;
}

export function changeView(
  id: string,
  change: { name?: string; filter?: TransactionFilter },
): void {
  updateSettings({
    savedViews: views().map((v) =>
      v.id === id
        ? {
            ...v,
            ...(change.name === undefined
              ? {}
              : { name: change.name.trim().slice(0, VIEW_NAME_MAX) }),
            ...(change.filter === undefined ? {} : { filter: setParts(change.filter) }),
          }
        : v,
    ),
  });
}

export function removeView(id: string): void {
  updateSettings({ savedViews: views().filter((v) => v.id !== id) });
}
