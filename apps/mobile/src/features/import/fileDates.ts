import { formatShortDate, todayLocal, type LocalDate } from '@manaclaude/shared';

/** "Dec 18", with the year when it isn't this one: files reach back years. */
export const fileDate = (date: LocalDate): string => formatShortDate(date, todayLocal());

export const fileSpan = (from: LocalDate, to: LocalDate): string =>
  from === to ? fileDate(from) : `${fileDate(from)} to ${fileDate(to)}`;
