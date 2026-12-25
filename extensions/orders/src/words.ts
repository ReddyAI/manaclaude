import type { OrderSource } from '@manaclaude/shared';
import type { Counts, Last, Run } from './state';

/** Everything the popup says about a shop, as plain sentences. */

export const NAME: Record<OrderSource, string> = { amazon: 'Amazon', target: 'Target' };

export function runText(run: Run): string {
  const shop = NAME[run.shop];
  if (run.signIn) return `Sign in to ${shop} in the tab that opened. Reading goes on after that.`;
  if (run.total === null) return `Looking through your ${shop} purchases...`;
  if (run.total === 0) return 'Nothing new.';
  return `Reading ${Math.min(run.done + 1, run.total)} of ${run.total}...`;
}

const orders = (n: number) => (n === 1 ? '1 order' : `${n} orders`);

function countsText(c: Counts): string {
  if (c.sent === 0) return 'Nothing new.';
  const parts: string[] = [];
  if (c.matched > 0) parts.push(`${c.matched} matched to a charge`);
  if (c.ambiguous > 0) parts.push(`${c.ambiguous} to look at in Passbook`);
  if (c.unmatched > 0) parts.push(`${c.unmatched} without a charge yet`);
  return parts.length > 0
    ? `Sent ${orders(c.sent)}: ${parts.join(', ')}.`
    : `Sent ${orders(c.sent)}.`;
}

function problemText(shop: OrderSource, last: Last): string | null {
  const name = NAME[shop];
  switch (last.problem) {
    case null:
      return null;
    case 'signed-out':
      return `You're signed out at ${name}. Press "Get orders" and sign in.`;
    case 'robot':
      return shop === 'amazon'
        ? 'Amazon wants to see that a person is there. Do its check in the tab, then try again.'
        : 'Target wants to see that a person is there. Leave it for an hour, then try again.';
    case 'changed':
      return `${name}'s pages look different from what this extension knows.`;
    case 'offline':
      return `${name} didn't answer.`;
    case 'stopped':
      return 'Stopped.';
    case 'closed':
      return `The ${name} tab was closed.`;
    case 'worker':
      return last.sending ?? "Your backend didn't take the orders.";
  }
}

export function lastText(shop: OrderSource, last: Last): string {
  const problem = problemText(shop, last);
  const parts = problem && last.counts.sent === 0 ? [problem] : [problem, countsText(last.counts)];
  if (last.unread > 0)
    parts.push(
      last.unread === 1 ? "1 order couldn't be read." : `${last.unread} orders couldn't be read.`,
    );
  return parts.filter((p) => p !== null).join(' ');
}

/** "today, 10:12 AM", "Dec 3" */
export function whenText(at: string, now = new Date()): string {
  const d = new Date(at);
  const days = Math.round(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) /
      86_400_000,
  );
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
