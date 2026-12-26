import { z } from 'zod';
import {
  freeColor,
  monthOf,
  todayLocal,
  type Goal,
  type RecurringItem,
  type Rule,
  type RuleAction,
  type RuleCondition,
} from '@manaclaude/shared';
import { selectAll, selectOne } from '../db/table';
import {
  budgetsTable,
  categoryGroupsTable,
  goalsTable,
  recurringTable,
  rulesTable,
} from '../db/tables';
import { addBill, editBill } from '../services/bills';
import { saveBudget } from '../services/budgets';
import { CATEGORY_ICONS, saveCategory } from '../services/categories';
import { saveGoal } from '../services/goals';
import { previewRule, saveRule, type RuleInput } from '../services/rules';
import { badRequest, conflict } from '../util/errors';
import { newId } from '../util/ids';
import { ADD, amount, CHANGE, currencyCode, minorUnits, month, said, tool, ymd } from './answers';
import { openNames, theOne, type Names } from './names';

/** Changes to what you plan with: budgets, bills, goals, categories and rules. */

const plain = (text: string) => text.trim().toLowerCase();
const name = z.string().trim().min(1).max(80);
const day = (what: string) => ymd.describe(`${what}, as YYYY-MM-DD`);

const billOut = (r: RecurringItem, names: Names) => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  frequency: r.frequency,
  expected: amount(r.expectedAmount, r.currency),
  amountVaries: r.isVariable,
  nextDueDate: r.nextDueDate,
  account: names.of(r.accountId),
  category: names.of(r.categoryId),
  status: r.status,
  decision: r.decision,
});

const goalOut = (g: Goal, names: Names) => ({
  id: g.id,
  name: g.name,
  kind: g.kind,
  target: amount(g.targetAmount, g.currency),
  targetDate: g.targetDate,
  accounts: g.accountIds.map((id) => names.of(id)),
  saved: g.manualProgress === null ? null : amount(g.manualProgress, g.currency),
});

const frequency = z.enum(['weekly', 'biweekly', 'monthly', 'quarterly', 'semiannual', 'annual']);
const bills = (db: D1Database) => selectAll(db, recurringTable, '', [], 'name');

const goalKind = z.enum(['savings', 'purchase', 'debt_payoff', 'retirement']);
const goals = (db: D1Database) => selectAll(db, goalsTable, '', [], 'name');
const counted = z
  .array(said('An account'))
  .max(50)
  .describe('Accounts whose balances count toward it. Without any, saved is what counts');
const savedSoFar = z
  .number()
  .int()
  .min(0)
  .describe('Saved so far in minor units, when no account counts toward it');

export const planTools = [
  tool(
    'set_budget',
    {
      title: 'Set a budget',
      description:
        "Set how much the user plans to spend in one category in a month, in place of what it was. Look at budget_status first when they say 'raise' or 'lower'.",
      inputSchema: {
        category: said('The spending category'),
        amount: z.number().int().min(0).describe('Minor units for the whole month'),
        month: month
          .optional()
          .describe(
            "Month as YYYY-MM on the user's own calendar. Without one it is this month in UTC",
          ),
        currency: currencyCode.optional(),
        laterMonths: z
          .boolean()
          .optional()
          .describe('True also changes the months after it that have a budget already'),
        rollover: z
          .boolean()
          .optional()
          .describe('True carries what is left, or overspent, into the next month'),
      },
      annotations: CHANGE,
    },
    async (args, { db, settings, currencyOf }) => {
      const names = await openNames(db);
      const category = names.category(args.category);
      if (category.kind !== 'expense')
        throw badRequest(`Budgets are for spending, and ${category.name} is not.`);
      const m = args.month ?? monthOf(todayLocal());
      const before = await selectOne(db, budgetsTable, 'category_id = ? AND month = ?', [
        category.id,
        m,
      ]);
      const saved = await saveBudget(db, {
        categoryId: category.id,
        month: m,
        amount: args.amount,
        currency: args.currency?.toUpperCase() ?? before?.currency ?? currencyOf(undefined),
        rollover: args.rollover ?? before?.rollover ?? settings.defaultRollover ?? false,
        flexType: before?.flexType ?? null,
        applyToLaterMonths: args.laterMonths,
      });
      const now = saved.find((b) => b.month === m)!;
      return {
        category: category.name,
        month: m,
        budget: amount(now.amount, now.currency),
        before: before ? amount(before.amount, before.currency) : null,
        rollover: now.rollover,
        laterMonthsChanged: args.laterMonths ? saved.length - 1 : 0,
      };
    },
  ),

  // ---- Bills, subscriptions and income ----------------------------------------

  tool(
    'add_bill',
    {
      title: 'Add a bill, subscription or income',
      description:
        'Add something that comes back: a bill, a subscription, or regular income. Check list_recurring first: Passbook finds most of them by itself.',
      inputSchema: {
        name: name.describe('The company, or what it is'),
        kind: z.enum(['bill', 'subscription', 'income']),
        amount: minorUnits.describe('What it usually is, in minor units and without a sign'),
        currency: currencyCode.optional(),
        frequency,
        nextDueDate: day('When it is due next').optional(),
        account: said('The account it is paid from, or paid into').optional(),
        category: said('The category').optional(),
        amountVaries: z.boolean().optional().describe('True for one like electricity'),
      },
      annotations: ADD,
    },
    async (args, { db, currencyOf }) => {
      const [names, have] = await Promise.all([openNames(db), bills(db)]);
      const same = have.find((r) => plain(r.name) === plain(args.name) && r.status !== 'cancelled');
      if (same)
        throw conflict(
          `${same.name} is there already (id ${same.id}). Change it with edit_bill, or give this one another name.`,
          'bill_exists',
        );
      const { recurring } = await addBill(db, {
        id: newId('rec_user'),
        name: args.name,
        kind: args.kind,
        frequency: args.frequency,
        expectedAmount: args.kind === 'income' ? args.amount : -args.amount,
        currency: currencyOf(args.currency),
        accountId: args.account ? names.account(args.account).id : null,
        categoryId: args.category ? names.category(args.category).id : null,
        nextDueDate: args.nextDueDate ?? null,
        isVariable: args.amountVaries ?? false,
      });
      return { bill: billOut(recurring, names) };
    },
  ),

  tool(
    'edit_bill',
    {
      title: 'Change a bill, subscription or income',
      description:
        "Change one bill, subscription or regular income: only what is given changes. Marking it cancelled only keeps Passbook from expecting it; the user still has to cancel with the company. Use decision 'cancel' for one they mean to cancel.",
      inputSchema: {
        bill: said('The bill'),
        name: name.optional(),
        kind: z.enum(['bill', 'subscription', 'income']).optional(),
        amount: minorUnits.optional().describe('In minor units, without a sign'),
        frequency: frequency.optional(),
        nextDueDate: day('When it is due next').optional(),
        account: said('The account').optional(),
        category: said('The category').optional(),
        amountVaries: z.boolean().optional(),
        status: z.enum(['active', 'paused', 'cancelled']).optional(),
        decision: z.enum(['keep', 'cancel', 'review']).optional(),
      },
      annotations: CHANGE,
    },
    async ({ bill, ...args }, { db }) => {
      const [names, have] = await Promise.all([openNames(db), bills(db)]);
      const item = theOne(have, bill, { one: 'bill', many: 'bills and income' });
      const kind = args.kind ?? item.kind;
      // A transfer that comes back can go either way, and keeps its own.
      const sign =
        kind === 'transfer' ? Math.sign(item.expectedAmount) : kind === 'income' ? 1 : -1;
      const fields = {
        ...(args.name === undefined ? {} : { name: args.name }),
        ...(args.kind === undefined ? {} : { kind: args.kind }),
        ...(args.amount === undefined && args.kind === undefined
          ? {}
          : { expectedAmount: sign * (args.amount ?? Math.abs(item.expectedAmount)) }),
        ...(args.frequency === undefined ? {} : { frequency: args.frequency }),
        ...(args.nextDueDate === undefined ? {} : { nextDueDate: args.nextDueDate }),
        ...(args.account === undefined ? {} : { accountId: names.account(args.account).id }),
        ...(args.category === undefined ? {} : { categoryId: names.category(args.category).id }),
        ...(args.amountVaries === undefined ? {} : { isVariable: args.amountVaries }),
        ...(args.status === undefined ? {} : { status: args.status }),
        ...(args.decision === undefined ? {} : { decision: args.decision }),
      };
      if (Object.keys(fields).length === 0) throw badRequest('Say what to change.');
      const { recurring } = await editBill(db, item.id, fields, todayLocal());
      return { bill: billOut(recurring, names) };
    },
  ),

  // ---- Goals --------------------------------------------------------------------

  tool(
    'add_goal',
    {
      title: 'Add a goal',
      description:
        'Add something the user is saving for, or a debt to pay off, with the amount and by when.',
      inputSchema: {
        name,
        kind: goalKind.optional().describe('savings when left out'),
        target: minorUnits.describe('The amount to reach, in minor units'),
        currency: currencyCode.optional(),
        targetDate: day('By when').optional(),
        accounts: counted.optional(),
        saved: savedSoFar.optional(),
      },
      annotations: ADD,
    },
    async (args, { db, currencyOf }) => {
      const [names, have] = await Promise.all([openNames(db), goals(db)]);
      const same = have.find((g) => plain(g.name) === plain(args.name));
      if (same)
        throw conflict(
          `There is a goal called ${same.name} already (id ${same.id}). Change it with edit_goal.`,
          'goal_exists',
        );
      const accountIds = (args.accounts ?? []).map((a) => names.account(a).id);
      const { goal } = await saveGoal(db, {
        id: newId('goal'),
        name: args.name,
        kind: args.kind ?? 'savings',
        targetAmount: args.target,
        currency: currencyOf(args.currency),
        targetDate: args.targetDate ?? null,
        accountIds,
        manualProgress: accountIds.length > 0 ? null : (args.saved ?? 0),
        color: freeColor(have),
      });
      return { goal: goalOut(goal, names) };
    },
  ),

  tool(
    'edit_goal',
    {
      title: 'Change a goal',
      description:
        'Change one goal: only what is given changes. Look at savings_goals first when the user says to add to what is saved.',
      inputSchema: {
        goal: said('The goal'),
        name: name.optional(),
        kind: goalKind.optional(),
        target: minorUnits.optional().describe('The amount to reach, in minor units'),
        targetDate: day('By when').nullable().optional().describe('null takes the date away'),
        accounts: counted.optional(),
        saved: savedSoFar.optional(),
      },
      annotations: CHANGE,
    },
    async ({ goal: which, ...args }, { db }) => {
      const [names, have] = await Promise.all([openNames(db), goals(db)]);
      const before = theOne(have, which, { one: 'goal', many: 'goals' });
      if (Object.values(args).every((v) => v === undefined))
        throw badRequest('Say what to change.');
      const accountIds = args.accounts?.map((a) => names.account(a).id) ?? before.accountIds;
      if (args.saved !== undefined && accountIds.length > 0)
        throw badRequest(
          `${before.name} follows the balance of ${accountIds.map((id) => names.of(id)).join(', ')}, so what is saved can't be typed in.`,
        );
      const { goal } = await saveGoal(db, {
        ...before,
        name: args.name ?? before.name,
        kind: args.kind ?? before.kind,
        targetAmount: args.target ?? before.targetAmount,
        targetDate: args.targetDate === undefined ? before.targetDate : args.targetDate,
        accountIds,
        manualProgress: accountIds.length > 0 ? null : (args.saved ?? before.manualProgress ?? 0),
      });
      return { goal: goalOut(goal, names) };
    },
  ),

  // ---- Categories and rules -------------------------------------------------------

  tool(
    'add_category',
    {
      title: 'Add a category',
      description:
        'Add a category to one of the groups from list_categories. The group says whether it is for spending, income or transfers.',
      inputSchema: {
        name: z.string().trim().min(1).max(60),
        group: said('The group'),
        icon: z.enum(CATEGORY_ICONS).optional(),
      },
      annotations: ADD,
    },
    async (args, { db }) => {
      const [names, groups] = await Promise.all([
        openNames(db),
        selectAll(db, categoryGroupsTable, '', [], '"order", name'),
      ]);
      const group = theOne(groups, args.group, { one: 'group', many: 'groups' });
      const same = names.categories.find((c) => plain(c.name) === plain(args.name));
      if (same)
        throw conflict(
          `There is a category called ${same.name} already (id ${same.id})${same.archived ? ', put away in the archive. The user can bring it back in the app' : ''}.`,
          'duplicate_category',
        );
      const others = names.categories.filter((c) => c.groupId === group.id && !c.archived);
      const saved = await saveCategory(db, {
        name: args.name,
        groupId: group.id,
        kind: group.kind,
        icon: args.icon ?? 'tag',
        color: freeColor(others),
        order: Math.max(-1, ...others.map((c) => c.order)) + 1,
        excludeFromBudget: false,
      });
      return { id: saved.id, category: saved.name, group: group.name, kind: saved.kind };
    },
  ),

  tool(
    'add_rule',
    {
      title: 'Add a rule',
      description:
        "Do something by itself with every new transaction whose name has a text in it, such as 'always put Shell under Gas'. It never changes what the user set by hand. The answer says how many past transactions it fits; to change those too, send the same rule again with alsoPast true once the user agrees.",
      inputSchema: {
        text: z
          .string()
          .trim()
          .min(3)
          .max(200)
          .describe('What the name has in it, whatever the case, such as "shell"'),
        lookIn: z
          .enum(['name', 'bank_text'])
          .optional()
          .describe(
            "name is what the app shows, and is used when left out; bank_text is the bank's own wording (rawName)",
          ),
        account: said('Only for this account').optional(),
        setCategory: said('The category to set').optional(),
        rename: z.string().trim().min(1).max(200).optional(),
        addTag: said('A tag to add').optional(),
        markReviewed: z.boolean().optional(),
        leaveOutOfReports: z.boolean().optional(),
        alsoPast: z.boolean().optional().describe('True also changes past transactions it fits'),
      },
      annotations: ADD,
    },
    async (args, { db }) => {
      const [names, rules] = await Promise.all([openNames(db), selectAll(db, rulesTable)]);
      const conditions: RuleCondition[] = [
        {
          field: args.lookIn === 'bank_text' ? 'rawName' : 'name',
          op: 'contains',
          value: args.text,
        },
      ];
      if (args.account)
        conditions.push({
          field: 'accountId',
          op: 'equals',
          value: names.account(args.account).id,
        });
      const category = args.setCategory ? names.category(args.setCategory) : null;
      const actions: RuleAction[] = [];
      if (category) actions.push({ type: 'set_category', categoryId: category.id });
      if (args.rename) actions.push({ type: 'set_name', name: args.rename });
      if (args.addTag) actions.push({ type: 'add_tag', tagId: names.tag(args.addTag).id });
      if (args.markReviewed) actions.push({ type: 'mark_reviewed' });
      if (args.leaveOutOfReports) actions.push({ type: 'exclude' });
      if (actions.length === 0) throw badRequest('Say what the rule does.');

      const same = (r: Rule) =>
        r.source === 'user' &&
        JSON.stringify([r.conditions, r.actions]) === JSON.stringify([conditions, actions]);
      const known = rules.find(same);
      const input: RuleInput = {
        name:
          known?.name ?? `${args.text}: ${category?.name ?? args.rename ?? 'rule'}`.slice(0, 200),
        enabled: true,
        priority: known?.priority ?? 100,
        match: 'all',
        conditions,
        actions,
      };
      const { rule, applied } = await saveRule(db, input, {
        id: known?.id,
        apply: args.alsoPast === true,
      });
      return {
        rule: rule.name,
        id: rule.id,
        created: !known,
        pastChanged: applied,
        pastItFits: args.alsoPast ? 0 : (await previewRule(db, input, rule.id)).changedByRule,
      };
    },
  ),
];
