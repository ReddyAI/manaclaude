import {
  formatFullDate,
  todayLocal,
  type AssistantStep,
  type AssistantStepRequest,
  type AssistantStepResponse,
} from '@manaclaude/shared';
import { api, BackendError, errorText } from '../../data/backend/client';
import { keptInTheEnd, keptSoFar, viewsSince } from '../../data/kept';
import { controlAt } from '../../design/reach';
import { AI_TOO_SLOW, aiWaitMs } from '../ask/askApi';
import { troubleOf } from '../ask/ManageUsage';
import { askedForView, endOf, isNo } from './ended';
import { act, settle, type Step } from './hands';
import { remembered } from './memory';
import { samePage, type Page } from './page';
import { PLACES } from './places';
import { stuck, unlessTouched, type Ending, type Talk } from './talk';

/**
 * The AI looks at the page as text, says what to press, and looks again. What
 * it may press is decided here, whatever it answers: nothing that deletes,
 * and a press that saves only straight after a look at the page, so a form is
 * always read back before it is kept.
 */

const LOOKS = 30;
/** Looks at a page that stays as it was, before it gives up. */
const SAME_LOOKS = 4;
const PAGE_MAX = 36_000;
const LOG_MAX = 60;

const PLACE_LIST = PLACES.map((p) => ({ id: p.id, about: `${p.names[0]}: ${p.about}` }));

/** "Fri, Dec 25, 2026 (2026-12-25), 14:05" */
export function nowText(now = new Date()): string {
  const today = todayLocal(now);
  const time = [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  return `${formatFullDate(today)} (${today}), ${time}`;
}

/** POST /v1/assistant/step */
const nextStep = (body: AssistantStepRequest): Promise<AssistantStepResponse> =>
  api('POST', '/v1/assistant/step', body, { timeoutMs: aiWaitMs() });

/** Why there is no next step, in plain words. */
export function stepFailure(e: unknown): string {
  if (e instanceof BackendError) {
    if (e.status === 404)
      return 'Your backend is older than this app and has no assistant yet. Adding cash and opening a page work without it.';
    if (e.code === 'ai_disabled')
      return 'AI is switched off, so nothing was sent to one. Turn it on in Settings, AI. Adding cash and opening a page work without it.';
    if (e.code === 'ai_unavailable') return `The AI didn't answer. ${e.message}`;
    if (e.late) return AI_TOO_SLOW;
  }
  return errorText(e);
}

function toStep({ do: what, on, text }: AssistantStep): Step | null {
  switch (what) {
    case 'tap':
    case 'enter':
      return on ? { do: what, on } : null;
    case 'type':
      return on ? { do: 'type', on, text: text ?? '' } : null;
    case 'open':
      return text ? { do: 'open', place: text } : null;
    case 'scroll':
      return { do: 'scroll', way: text === 'up' ? 'up' : 'down' };
    default:
      return { do: what };
  }
}

const sameControls = (a: Page, b: Page): boolean =>
  a.front === b.front &&
  a.controls.length === b.controls.length &&
  a.controls.every((c, i) => c.node === b.controls[i]!.node);

/** Steps that lead somewhere. What was typed is on the page already, and scrolling changes little. */
const LEADS: readonly Step['do'][] = ['tap', 'enter', 'open', 'back'];

/**
 * Does what the AI answered, up to the first thing that moves the page on or
 * can't be done. Hands back the page as it was when the last step should have
 * changed it, or 'yours' after a button that was left to you.
 */
async function carryOut(
  steps: readonly AssistantStep[],
  page: Page,
  log: string[],
  talk: Talk,
): Promise<Page | 'yours' | undefined> {
  for (const [i, raw] of steps.entries()) {
    const step = toStep(raw);
    if (!step) return undefined;
    if (i > 0 && step.do === 'tap') {
      const found = page.controls.find((c) => c.n === step.on);
      if (found && controlAt(found.node)?.saves) {
        log.push(`Not pressed yet: "${found.label}" saves, so read the page again first.`);
        return undefined;
      }
    }
    const outcome = await act(step, page, talk.checkpoint);
    log.push(outcome.said);
    if (outcome.yours) {
      await talk.handOver(outcome.yours);
      log.push(`They were asked to press "${outcome.yours}" themselves, and said to go on.`);
      return 'yours';
    }
    if (!outcome.ok) return undefined;
    const was = LEADS.includes(step.do) ? page : undefined;
    if (i === steps.length - 1) return was;
    // The other steps were meant for the page as it was: their numbers hold only while it is the same.
    if (!sameControls(page, await settle(talk.checkpoint, was))) return undefined;
  }
  return undefined;
}

export async function workWithAi(goal: string, talk: Talk): Promise<Ending> {
  const log: string[] = [];
  const before = remembered();
  const start = keptSoFar();
  /** You were handed a button, or called something off. The AI isn't sent back to try again then. */
  let yours = false;
  /** It was told that nothing was saved. */
  let again = false;
  let seen: Page | undefined;
  let same = 0;
  /** The page a press was made on, until it is seen what that did. */
  let pressed: Page | undefined;
  for (let turn = 0; turn < LOOKS; turn += 1) {
    let ended: Ending | undefined;
    const look = async () => {
      const page = await settle(talk.checkpoint, pressed);
      pressed = undefined;
      same = seen && samePage(seen, page) ? same + 1 : 1;
      seen = page;
      if (same > SAME_LOOKS) {
        ended = stuck('Nothing on the screen changed any more, so I stopped.');
        return;
      }
      let reply: AssistantStepResponse;
      try {
        reply = await nextStep({
          goal,
          log: log.slice(-LOG_MAX),
          before,
          page: {
            title: page.title.slice(0, 200),
            sheet: page.sheet,
            text: page.text.slice(0, PAGE_MAX),
          },
          places: PLACE_LIST,
          now: nowText(),
        });
      } catch (e) {
        ended = stuck(stepFailure(e), troubleOf(e));
        return;
      }
      await talk.checkpoint();
      if (reply.status === 'done') {
        const kept = (await keptInTheEnd(start)) || askedForView(goal, viewsSince(start));
        await talk.checkpoint();
        const end = endOf({ goal, say: reply.say, kept, yours, again });
        if (typeof end === 'string') {
          log.push(end);
          again = true;
          seen = undefined;
        } else ended = end;
      } else if (reply.status === 'stuck') ended = stuck(reply.say);
      else if (reply.status === 'ask') {
        const answer = await talk.ask(reply.say, reply.choices);
        log.push(`You asked: ${reply.say}`, `They answered: ${answer}`);
        if (isNo(answer)) yours = true;
        seen = undefined;
      } else {
        if (reply.say) talk.say(reply.say);
        const was = await carryOut(reply.steps, page, log, talk);
        if (was === 'yours') yours = true;
        else pressed = was;
      }
    };
    await unlessTouched(look, (changes) => {
      log.push('They paused you and used the app for a moment, so the page may be another one.');
      for (const c of changes)
        log.push(`They changed "${c.label}" from "${c.from}" to "${c.to}" themselves. Keep that.`);
      seen = undefined;
    });
    if (ended !== undefined) return ended;
  }
  return stuck(`I looked at the screen ${LOOKS} times without finishing, so I stopped.`);
}
