import type { CreditAnswer, Id } from '@manaclaude/shared';
import { answerAsk } from '../sharing/actions';
import { answerCredit } from './actions';
import type { ReviewAsk } from './reviewQueue';

/** Your answer to a question in the review queue; `choice` where it has more than a yes. */
export function answerReview(id: Id, ask: ReviewAsk | undefined, choice?: CreditAnswer): void {
  if (!ask) return;
  if (ask.kind !== 'money_back') answerAsk(id, ask);
  else if (choice) answerCredit(id, choice);
}
