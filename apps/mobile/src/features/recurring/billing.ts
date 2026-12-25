import type { BilledBy, RecurringItem, Transaction } from '@manaclaude/shared';

/**
 * Who takes the money for a subscription, and how one is cancelled there. A
 * plan bought inside an app is cancelled with the store that sold it, which
 * the bank's text usually gives away.
 */

export const BILLED_BY_LABEL: Record<BilledBy, string> = {
  company: 'The company itself',
  apple: 'Apple',
  google_play: 'Google Play',
  amazon: 'Amazon',
  paypal: 'PayPal',
  phone_company: 'Your phone company',
};

/** From the bank's text of a charge; null when it doesn't say. */
export function guessBilledBy(rawName: string): BilledBy | null {
  if (/\bapple[. ]com[/ ]?bill|\bitunes\b/i.test(rawName)) return 'apple';
  if (/\bgoogle ?\*|\bgoogle play\b|\bg\.co\/helppay/i.test(rawName)) return 'google_play';
  if (/\b(?:amazon (?:prime|digital|music|kids)|prime video|audible|kindle)\b/i.test(rawName))
    return 'amazon';
  if (/\bpaypal\b/i.test(rawName)) return 'paypal';
  return null;
}

export function billedByOf(
  item: RecurringItem,
  noted: BilledBy | undefined,
  latest: Pick<Transaction, 'rawName'> | undefined,
): { by: BilledBy; guessed: boolean } {
  if (noted) return { by: noted, guessed: false };
  return { by: guessBilledBy(latest?.rawName ?? item.name) ?? 'company', guessed: true };
}

export interface CancelSteps {
  steps: string[];
  note?: string;
}

/** How to cancel, in the order you do it. */
export function cancelSteps(by: BilledBy, name: string): CancelSteps {
  switch (by) {
    case 'apple':
      return {
        steps: [
          'On an iPhone, iPad or Mac, open Settings and pick your name.',
          'Open Subscriptions and pick it.',
          'Choose Cancel Subscription.',
        ],
        note: 'Without an Apple device, open the Apple Music or Apple TV app on Windows and look for Subscriptions in your account.',
      };
    case 'google_play':
      return {
        steps: [
          'Open the Play Store app and tap your picture.',
          'Open Payments & subscriptions, then Subscriptions.',
          'Pick it and choose Cancel subscription.',
        ],
        note: "Deleting the app doesn't cancel it.",
      };
    case 'amazon':
      return {
        steps: [
          'Sign in to Amazon and open Account & Lists, then Memberships & Subscriptions.',
          'Pick it and choose Manage subscription.',
          'Turn it off there.',
        ],
      };
    case 'paypal':
      return {
        steps: [
          'Sign in to PayPal and open Settings, then Payments.',
          'Open Automatic payments and pick the company.',
          'Cancel it there.',
        ],
        note: 'Tell the company too, so it knows you left and does not count you as behind.',
      };
    case 'phone_company':
      return {
        steps: [
          "Open your phone company's app or site.",
          'Look for add-ons or subscriptions on your plan.',
          'Remove it there, or ask them to.',
        ],
      };
    case 'company':
      return {
        steps: [
          `Sign in to ${name} on its own site or app.`,
          'Look for Account, Billing or Membership.',
          'Cancel there and keep the email that confirms it.',
        ],
      };
  }
}
