import {
  AI_SERVICE_NAMES,
  THINKING_LEVELS,
  THINKING_NAMES,
  USUAL_THINKING,
  aiModelName,
  type AiChoice,
  type AiModel,
  type AiModelsResponse,
  type AiProvider,
  type AiStatusResponse,
  type AiTryRequest,
  type AiTryResponse,
  type Settings,
  type ThinkingLevel,
} from '@manaclaude/shared';

/** What is picked for a service, with one part changed. `undefined` goes back to the usual. */
export function withChoice(
  settings: Settings,
  provider: AiProvider,
  change: AiChoice,
): Pick<Settings, 'aiChoices'> {
  const { model, thinking } = { ...settings.aiChoices?.[provider], ...change };
  return {
    aiChoices: {
      ...settings.aiChoices,
      [provider]: { ...(model ? { model } : {}), ...(thinking ? { thinking } : {}) },
    },
  };
}

/** The picked level, or the next lower one the model takes: what the backend does with it too. */
export function levelFor(
  levels: readonly ThinkingLevel[],
  picked: ThinkingLevel,
): ThinkingLevel | undefined {
  const upTo = THINKING_LEVELS.slice(0, THINKING_LEVELS.indexOf(picked) + 1);
  return upTo.reverse().find((l) => levels.includes(l)) ?? levels[0];
}

/** The two ways to use ChatGPT, and which one answers when you pick it. */
export type ChatGptWay = Extract<AiProvider, 'openai' | 'chatgpt_plan'>;
export const isChatGpt = (provider: AiProvider): provider is ChatGptWay =>
  provider === 'openai' || provider === 'chatgpt_plan';

/** A plan costs nothing on top, so it goes first, unless only a key is there. Undefined `plan`: a backend that can't link one. */
export function chatGptWay(status: AiStatusResponse | null): ChatGptWay {
  if (!status || status.plan === undefined) return 'openai';
  return status.configured.chatgpt_plan || !status.configured.openai ? 'chatgpt_plan' : 'openai';
}

export interface Picked {
  /** null: nothing is picked, and there is no usual one that this service is sure to have. */
  model: { id: string; name: string } | null;
  /** The levels to pick from. */
  levels: readonly ThinkingLevel[];
  /** null: left to the service. */
  thinking: ThinkingLevel | null;
}

/** What answers for a service with the choices as they are. */
export function pickedFor(
  settings: Settings,
  provider: AiProvider,
  offer: AiModelsResponse | null,
): Picked {
  const choice = settings.aiChoices?.[provider];
  const known = (id: string): AiModel | undefined => offer?.models.find((m) => m.id === id);
  const usual = offer && (provider !== 'openai_compatible' || known(offer.usual)) && offer.usual;
  const id = choice?.model ?? (usual || null);
  const model = id === null ? undefined : known(id);
  const levels = model?.thinking ?? THINKING_LEVELS;
  const wanted = choice?.thinking ?? (provider === 'openai_compatible' ? null : USUAL_THINKING);
  return {
    model: id === null ? null : { id, name: model?.name ?? aiModelName(id) },
    levels,
    thinking: wanted === null ? null : (levelFor(levels, wanted) ?? null),
  };
}

/** The AI in a word or two, for a line in a list: the picked model, or else its service. */
export function aiInUse(settings: Settings): string {
  const picked = settings.aiChoices?.[settings.aiProvider]?.model;
  if (picked) return aiModelName(picked);
  return settings.aiProvider === 'openai_compatible'
    ? 'another service'
    : AI_SERVICE_NAMES[settings.aiProvider];
}

const seconds = (n: number) => (n < 1 ? 'under a second' : n === 1 ? '1 second' : `${n} seconds`);

const sentence = (words: string) => (/[.!?]"?$/.test(words) ? words : `${words}.`);

/** How a try-out went: whether it answers, whether it can press buttons, and what it did if not. */
export function tryText(asked: AiTryRequest, got: AiTryResponse): string {
  const how = got.thinking ? ` with ${THINKING_NAMES[got.thinking].toLowerCase()} thinking` : '';
  const less =
    asked.thinking && got.thinking !== asked.thinking
      ? ` It doesn't take ${THINKING_NAMES[asked.thinking].toLowerCase()} thinking, so it used ${
          got.thinking ? 'the most it takes' : 'none'
        }.`
      : '';
  const name = aiModelName(got.model);
  // A backend from before it asked a question as well.
  if (got.answers === undefined)
    return `${name} answered a practice page in ${seconds(got.seconds)}${how}, ${
      got.passed
        ? 'and pressed the right button'
        : "but didn't press the right button. A stronger model or more thinking helps"
    }.${less}`;
  const took = ` It took ${seconds(got.seconds)} for the practice page${how}.`;
  if (got.passed)
    return got.answers
      ? `${name} answers questions and can press buttons.${took}${less}`
      : `${name} can press buttons, but it got a plain question about money wrong. Pick a stronger model for Ask.${took}${less}`;
  const did = got.did
    ? ` In place of pressing Save on a practice page, it ${sentence(got.did)}`
    : '';
  const can = got.answers
    ? `${name} answers questions, but it can't press buttons.`
    : `${name} got a plain question about money wrong, and it can't press buttons either.`;
  return `${can}${did} A stronger model or more thinking helps.${took}${less}`;
}

/** What a level is good for, under its name. */
export const THINKING_NOTES: Record<ThinkingLevel, string> = {
  low: 'The fastest and cheapest',
  medium: 'The usual, and enough for most things',
  high: 'Longer waits, for harder questions',
  xhigh: 'A step can take a minute or more',
  max: 'The most it can do. The slowest, and costs the most',
};
