import type { Category, Tag } from '../model/category';
import type { Id, LocalDate } from '../model/common';
import { SETTINGS_LIMITS } from '../model/settings';
import type { ShareSplit, Sharing, SharingRule } from '../model/sharing';
import type { Transaction } from '../model/transaction';
import { payerName, ruleFor, shopKey } from './auto';
import { isEqualSplit } from './divide';

/**
 * Changes to what you chose about shared costs (`Settings.sharing`), as plain
 * functions of the old choice. The app stores them when you tap, the backend
 * when an assistant you connected does it for you.
 */

/** The category other people's parts go in: the first one for transfers, so no report counts them. */
export function othersCategoryId(categories: readonly Category[]): Id | null {
  const transfers = categories.filter((c) => c.kind === 'transfer' && !c.archived);
  return (transfers.find((c) => c.id === 'cat_transfer') ?? transfers[0])?.id ?? null;
}

const without = (list: readonly Id[], id: Id) => list.filter((x) => x !== id);

/** This one stays yours alone, whatever is always shared. */
export function leaveAlone(s: Sharing, transactionId: Id): Sharing {
  return {
    ...s,
    waiting: s.waiting.filter((w) => w.transactionId !== transactionId),
    leftAlone: [...without(s.leftAlone, transactionId), transactionId].slice(
      -SETTINGS_LIMITS.sharingLeftAlone,
    ),
  };
}

export function noLongerAlone(s: Sharing, transactionId: Id): Sharing {
  return s.leftAlone.includes(transactionId)
    ? { ...s, leftAlone: without(s.leftAlone, transactionId) }
    : s;
}

/** A pending purchase to divide once it posts. */
export function letWait(s: Sharing, transactionId: Id, split: ShareSplit): Sharing {
  return {
    ...s,
    waiting: [
      ...s.waiting.filter((w) => w.transactionId !== transactionId),
      { transactionId, split },
    ].slice(-SETTINGS_LIMITS.sharingWaiting),
  };
}

export function stopWaiting(s: Sharing, ids: readonly Id[]): Sharing {
  const waiting = s.waiting.filter((w) => !ids.includes(w.transactionId));
  return waiting.length === s.waiting.length ? s : { ...s, waiting };
}

/** The standing choice for one shop or account, in place of the one it had. */
export function putSharingRule(s: Sharing, rule: SharingRule): Sharing {
  const same = (r: SharingRule) =>
    r.on === rule.on &&
    (rule.on === 'shop' ? shopKey(r.match) === shopKey(rule.match) : r.match === rule.match);
  const had = s.rules.find(same);
  if (had) return { ...s, rules: s.rules.map((r) => (r === had ? { ...rule, id: had.id } : r)) };
  return { ...s, rules: [...s.rules, rule].slice(-SETTINGS_LIMITS.sharingRules) };
}

export function dropSharingRule(s: Sharing, ruleId: Id): Sharing {
  return { ...s, rules: s.rules.filter((r) => r.id !== ruleId) };
}

/** The choice for a shop itself, whatever its card's is. */
export function shopRule(s: Sharing, name: string, date: LocalDate): SharingRule | null {
  return ruleFor(
    { name, accountId: '', date },
    s.rules.filter((r) => r.on === 'shop'),
  );
}

/** Remembers whose name is on a payment, so the next one needs no question. */
export function rememberPayer(s: Sharing, person: Tag, txn: Transaction): Sharing {
  const name = payerName(txn.rawName) ?? payerName(txn.name);
  if (!name || name === person.name.trim().toLowerCase()) return s;
  return addPayer(s, person.id, name);
}

export function addPayer(s: Sharing, person: Id, name: string): Sharing {
  const kept = name.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 100);
  const had = s.paysAs[person] ?? [];
  if (!kept || had.includes(kept)) return s;
  return {
    ...s,
    paysAs: { ...s.paysAs, [person]: [...had, kept].slice(-SETTINGS_LIMITS.sharingPeople) },
  };
}

export function dropPayer(s: Sharing, person: Id, name: string): Sharing {
  const left = (s.paysAs[person] ?? []).filter((n) => n !== name);
  const paysAs = { ...s.paysAs };
  if (left.length > 0) paysAs[person] = left;
  else delete paysAs[person];
  return { ...s, paysAs };
}

/** Nothing chosen about someone stays once they are removed. */
export function forgetPerson(s: Sharing, person: Id): Sharing {
  const has = (split: ShareSplit) => split.others.some((o) => o.person === person);
  const paysAs = { ...s.paysAs };
  delete paysAs[person];
  return {
    ...s,
    rules: s.rules.filter((r) => !has(r.split)),
    waiting: s.waiting.filter((w) => !has(w.split)),
    paysAs,
  };
}

/** "Equally with Sam and Priya", "You 60%, Sam 40%" or "All for Sam". */
export function splitText(split: ShareSplit, nameOf: (person: Id) => string): string {
  const names = split.others.map((o) => nameOf(o.person));
  const together =
    names.length <= 1
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  if (split.mine === 0) return `All for ${together}`;
  if (isEqualSplit(split)) return `Equally with ${together}`;
  const total = split.mine + split.others.reduce((sum, o) => sum + o.weight, 0);
  const percent = (weight: number) => `${Math.round((weight * 10_000) / total) / 100}%`;
  return [
    `You ${percent(split.mine)}`,
    ...split.others.map((o) => `${nameOf(o.person)} ${percent(o.weight)}`),
  ].join(', ');
}
