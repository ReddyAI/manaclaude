import {
  formatShortDate,
  todayLocal,
  type Problem,
  type ProblemKind,
  type ProblemLine,
  type ProblemReport,
} from '@manaclaude/shared';
import { pageName } from '../../navigation/breadcrumbs';
import { REPOSITORY } from '../status/updates';

/** A report in words: for the list in Status, and as text to give to Claude. */

type Told = Pick<ProblemLine, 'kind' | 'page' | 'name' | 'message'>;

/** "Transactions", or the route of a page without a name. "" when none was open. */
export const pageOf = (route: string): string => (route ? pageName(route.split('/')) || route : '');

export function titleOf({ kind, page, name }: Told): string {
  const where = pageOf(page);
  switch (kind) {
    case 'page':
      return where ? `${where} couldn't be shown` : "A page couldn't be shown";
    case 'crash':
    case 'native_crash':
      return where ? `The app closed by itself on ${where}` : 'The app closed by itself';
    case 'not_answering':
      return where ? `The app stopped answering on ${where}` : 'The app stopped answering';
    case 'worker':
      return `Your backend had an error in ${page}`;
    case 'code':
    case 'promise':
      return where ? `Something went wrong on ${where}` : `Something went wrong (${name})`;
  }
}

/** "Dec 28, 3:04 PM, 3 times" */
export function whenOf(p: { at: string; lastAt?: string; times: number }, today: string): string {
  const last = new Date(p.lastAt ?? p.at);
  const time = last.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return [
    `${formatShortDate(todayLocal(last), today)}, ${time}`,
    p.times > 1 ? `${p.times} times` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

const WHAT: Record<ProblemKind, string> = {
  page: "a page couldn't be drawn",
  code: 'an error in a press or a timer',
  promise: 'an error in work nobody waited for',
  crash: 'Android closed the app after an error',
  native_crash: 'Android closed the app after an error in native code',
  not_answering: 'Android closed the app because it stopped answering',
  worker: 'an error in the Worker',
};
const DID = {
  opened: 'opened',
  pressed: 'pressed',
  asked: 'asked',
  left: 'left the app',
  came_back: 'came back to the app',
  started: 'started the app',
} as const;

const part = (title: string, lines: readonly string[]): string | null =>
  lines.length > 0 ? [`${title}:`, ...lines.map((l) => `  ${l}`)].join('\n') : null;

/** The whole report as text. Nothing in it is private, so it can go anywhere. */
export function textForClaude(p: Problem | ProblemReport): string {
  const own = 'number' in p ? p : null;
  const { app, os } = p;
  const ranOn = own?.worker
    ? `The Worker ran commit ${own.worker}.`
    : app
      ? `App ${app.version}${app.commit ? ` from commit ${app.commit}` : ', built on a computer'}, on ${os}.`
      : null;
  return [
    `Passbook (${REPOSITORY}), ${own ? `problem ${own.number}` : 'a problem my backend has no number for yet'}: ${WHAT[p.kind]}.`,
    [
      `${p.name}: ${p.message ?? 'its message is left out, because it could hold something private.'}`,
      p.page ? `Where: ${p.page}` : null,
      `When: ${p.at}${own && own.lastAt !== p.at ? `, last ${own.lastAt}` : ''}, ${p.times === 1 ? 'once' : `${p.times} times`}`,
      ranOn,
    ]
      .filter(Boolean)
      .join('\n'),
    part('In the code, the innermost first', p.places),
    part('Parts of the page around it', p.parts),
    part(
      'The last steps, in seconds before it',
      p.steps.map((s) =>
        [
          s.ago.toFixed(1),
          DID[s.did],
          s.what,
          s.status === undefined ? null : s.status === 0 ? '(no answer)' : `(${s.status})`,
        ]
          .filter(Boolean)
          .join(' '),
      ),
    ),
  ]
    .filter(Boolean)
    .join('\n\n');
}
