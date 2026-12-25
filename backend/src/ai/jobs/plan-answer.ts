import { formatMoney, type Settings } from '@manaclaude/shared';
import { forecastItems, recurringForecast } from '../../services/recurring-forecast';
import { currentPlan } from '../../services/spending-plan';

/** Answer focused planning questions on the Worker, without sending schedules to an AI provider. */
export async function planAnswer(
  db: D1Database,
  settings: Settings,
  today: string,
  question: string,
) {
  if (/\b(?:last|previous|yesterday|ago|historical|spent|paid|why)\b/i.test(question)) return null;
  if (
    /\bspending plan\b/i.test(question) &&
    /\b(?:left|remaining|how much|show)\b/i.test(question)
  ) {
    const plan = await currentPlan(db, settings, today, settings.primaryCurrency);
    if (plan.missingPlanningRates.length || plan.transactionsWithoutRate)
      return 'Exchange rates are missing for part of your plan or spending. I can’t calculate a reliable amount remaining.';
    if (!plan.remaining)
      return 'No income is known for this month. Set one on Spending plan, under Budgets, to see what is left.';
    const label = plan.remaining.minor < 0 ? 'over plan' : 'left';
    const less = [
      `${plan.bills!.formatted} for bills and subscriptions`,
      ...(plan.setAsideForRareBills!.minor
        ? [`${plan.setAsideForRareBills!.formatted} set aside for bills that come less often`]
        : []),
      ...(plan.plannedCosts!.minor ? [`${plan.plannedCosts!.formatted} for planned costs`] : []),
      ...(plan.savings!.minor ? [`${plan.savings!.formatted} for savings`] : []),
    ];
    return `Through ${today}, you have ${formatMoney(Math.abs(plan.remaining.minor), plan.currency)} ${label} in your monthly plan (${plan.currency}). Income is ${plan.income!.formatted}, ${plan.incomeFrom}. The plan subtracts ${less.join(', ')} and the ${plan.spentOutsideBills!.formatted} you spent on everything else. Hidden accounts are excluded.`;
  }
  const payday =
    /\b(?:due|bills?|charges?|payments?|subscriptions?|owe)\b/i.test(question) &&
    /\b(?:before|until|by|on) (?:my |the )?(?:next )?(?:payday|paycheck|pay day|pay check|income|salary)\b/i.test(
      question,
    );
  const annual =
    /\bsubscriptions?\b/i.test(question) &&
    /\b(?:annual(?:ly)?|yearly|per year|a year|each year)\b/i.test(question);
  const upcoming =
    /\b(?:bills?|subscriptions?|recurring payments?)\b/i.test(question) &&
    /\bnext 30 days\b/i.test(question);
  if (!payday && !annual && !upcoming) return null;
  const { totals, through } = recurringForecast(await forecastItems(db), today, 30);
  if (!totals.length)
    return 'No active bills, subscriptions or income found. Add them in Recurring to get a forecast.';
  const lines = totals.map((t) => {
    const parts: string[] = [];
    if (annual) {
      parts.push(`Active subscriptions cost about ${t.annualSubscriptions.formatted} per year.`);
      if (t.annualMarkedForCancellation.minor > 0)
        parts.push(
          `That includes ${t.annualMarkedForCancellation.formatted} marked for cancellation.`,
        );
    }
    if (payday) {
      parts.push(
        t.nextIncome
          ? `${t.dueBeforeIncome!.formatted} is due before your next scheduled income on ${t.nextIncome}. Another ${t.dueOnIncomeDay!.formatted} is due that day.`
          : 'No income is scheduled in this window.',
      );
    }
    if (upcoming || (payday && !t.nextIncome))
      parts.push(
        `Bills and subscriptions total ${t.billsAndSubscriptions.formatted} in this window.`,
      );
    const omitted = t.missingDueDates + t.pastDueDates;
    if ((upcoming || payday) && omitted > 0)
      parts.push(
        `The calendar excludes ${omitted} ${omitted === 1 ? 'item' : 'items'} with missing or past due dates.`,
      );
    return `${t.currency} · ${parts.join(' ')}`;
  });
  return [
    payday || upcoming
      ? `Estimates from ${today} through ${through}, excluding hidden accounts.`
      : 'Annual estimates at current prices, excluding hidden accounts.',
    ...lines,
  ].join('\n');
}
