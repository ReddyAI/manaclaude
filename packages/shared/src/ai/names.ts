import { THINKING_LEVELS, type AiProvider, type ThinkingLevel } from '../model/settings';

/** The AI services by the names people know them by. */
export const AI_SERVICE_NAMES: Record<AiProvider, string> = {
  workers_ai: 'Cloudflare',
  anthropic: 'Claude',
  openai: 'ChatGPT',
  chatgpt_plan: 'ChatGPT',
  gemini_paid: 'Gemini',
  openai_compatible: 'Another service',
};

export const THINKING_NAMES: Record<ThinkingLevel, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};

/** The wanted level, or the next lower one of those a model takes, or its lowest. Undefined when it takes none. */
export function levelFor(
  levels: readonly ThinkingLevel[],
  wanted: ThinkingLevel,
): ThinkingLevel | undefined {
  const upTo = THINKING_LEVELS.slice(0, THINKING_LEVELS.indexOf(wanted) + 1);
  return upTo.reverse().find((l) => levels.includes(l)) ?? levels[0];
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A model's name as its maker writes it, for services that only give an id. An
 * id of another shape stays as it is.
 */
export function aiModelName(id: string): string {
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/.exec(id);
  if (claude) return `Claude ${capital(claude[1]!)} ${claude.slice(2).filter(Boolean).join('.')}`;
  const gpt = /^gpt-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/.exec(id);
  if (gpt) {
    const rest = gpt[2]!.split('-').filter(Boolean);
    // OpenAI writes its small ones in lower case.
    const words = rest.map((w) => (w === 'mini' || w === 'nano' ? w : capital(w)));
    return [`GPT-${gpt[1]}`, ...words].join(' ');
  }
  if (/^gemini-[a-z0-9.-]+$/.test(id)) return id.split('-').map(capital).join(' ');
  // Cloudflare's, which start with the maker.
  const llama = /^@cf\/meta\/llama-(\d+(?:\.\d+)?)-(\w+)/.exec(id);
  if (llama) return `Llama ${llama[1]} ${capital(llama[2]!).replace(/^(\d+)b$/i, '$1B')}`;
  // OpenAI writes these the way their ids are.
  const oss = /^@cf\/openai\/(gpt-oss-\d+b)$/.exec(id);
  if (oss) return oss[1]!;
  const other = /^@cf\/[\w-]+\/(qwen|gemma|glm|mistral)-?([\w.-]+)$/.exec(id);
  if (other) {
    const words = other[2]!.split('-').filter((w) => !/^(it|instruct|fp8|fast|a\d+b)$/.test(w));
    const maker = other[1] === 'glm' ? 'GLM' : capital(other[1]!);
    return [maker, ...words.map((w) => capital(w).replace(/^(\d+)b$/, '$1B'))].join(' ');
  }
  return id;
}
