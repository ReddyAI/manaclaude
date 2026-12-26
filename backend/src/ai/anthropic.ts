import Anthropic from '@anthropic-ai/sdk';
import { THINKING_LEVELS, type AiModel, type ThinkingLevel } from '@manaclaude/shared';
import { toBase64 } from './base64';
import { LevelRefused, roomFor, withThinking } from './thinking';
import { declined, noText, onTheWay, ranOut, refused } from './trouble';
import type { AiClient, AiDeps, AiRequest, Brain } from './types';

/** Claude, through Anthropic's own library. */

const TEN_MINUTES = 600_000;

function connect(apiKey: string, deps: AiDeps): Anthropic {
  return new Anthropic({
    apiKey,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    maxRetries: 2,
    // Set here, because the library refuses a long answer in one piece without a limit of our own.
    timeout: TEN_MINUTES,
  });
}

/** An error from the service in our own words. Anything else goes on as it is. */
function explained(e: unknown): unknown {
  if (e instanceof Anthropic.APIConnectionTimeoutError)
    return onTheWay('anthropic', new DOMException('', 'TimeoutError'), TEN_MINUTES);
  if (e instanceof Anthropic.APIConnectionError) return onTheWay('anthropic', null, TEN_MINUTES);
  if (!(e instanceof Anthropic.APIError) || typeof e.status !== 'number') return e;
  return refused('anthropic', e.status, {
    code: /credit balance/i.test(e.message) ? 'insufficient_quota' : e.type,
  });
}

/** Models that turned down having another model step in when they decline. */
const noStandIn = new Set<string>();

function contentOf(req: AiRequest): Anthropic.Beta.BetaContentBlockParam[] {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (req.pdf) {
    content.push({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: toBase64(req.pdf.data) },
    });
  }
  if (req.image) {
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: req.image.mediaType as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif',
        data: toBase64(req.image.data),
      },
    });
  }
  content.push({ type: 'text', text: req.prompt });
  return content;
}

export function anthropic(apiKey: string, brain: Brain, deps: AiDeps): AiClient {
  const client = connect(apiKey, deps);
  const { model } = brain;

  async function send(req: AiRequest, effort: ThinkingLevel | null) {
    const standIn = !noStandIn.has(model);
    try {
      return await client.beta.messages.create({
        model,
        max_tokens: roomFor(req.maxTokens ?? 4000, effort),
        ...(standIn
          ? { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }
          : {}),
        system: [
          {
            type: 'text',
            text: req.system,
            ...(req.repeats ? { cache_control: { type: 'ephemeral' as const } } : {}),
          },
        ],
        // The older models only think when told to.
        ...(effort ? { thinking: { type: 'adaptive' as const } } : {}),
        output_config: {
          ...(effort ? { effort } : {}),
          ...(req.schema
            ? {
                format: {
                  type: 'json_schema' as const,
                  schema: req.schema as unknown as Record<string, unknown>,
                },
              }
            : {}),
        },
        messages: [{ role: 'user', content: contentOf(req) }],
      });
    } catch (e) {
      if (e instanceof Anthropic.BadRequestError) {
        if (standIn && /fallback/i.test(e.message)) {
          noStandIn.add(model);
          return send(req, effort);
        }
        if (effort && /effort/i.test(e.message)) throw new LevelRefused();
        if (effort && /thinking/i.test(e.message)) throw new LevelRefused(true);
      }
      throw explained(e);
    }
  }

  return {
    provider: 'anthropic',
    async complete(req) {
      let used: ThinkingLevel | null = null;
      const answer = () =>
        withThinking(model, req.asked ? brain.thinking : 'low', (level) => {
          used = level;
          return send(req, level);
        });
      let message = await answer();
      // An answer that missed the schema can come out right the second time.
      if (message.stop_reason === 'schema_enforcement_failed') message = await answer();
      if (message.stop_reason === 'refusal') throw declined('anthropic');
      const texts = message.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
        .map((b) => b.text);
      // With a schema, the answer is the last thing it wrote.
      const text = req.schema ? (texts.at(-1) ?? '') : texts.join('');
      if (message.stop_reason === 'max_tokens' && (req.schema || !text)) throw ranOut('anthropic');
      if (!text) throw noText('anthropic');
      req.onUsed?.({ model, thinking: used });
      return text;
    },
  };
}

/** The models this key may use, newest first, with the levels of thinking each takes. */
export async function anthropicModels(apiKey: string, deps: AiDeps): Promise<AiModel[]> {
  const models: AiModel[] = [];
  try {
    for await (const m of connect(apiKey, deps).models.list({ limit: 1000 })) {
      const can = m.capabilities;
      // Without these two it can't answer in the form the app reads.
      if (m.lifecycle === 'retired' || (can && !can.structured_outputs.supported)) continue;
      const levels = can && THINKING_LEVELS.filter((l) => can.effort[l]?.supported);
      if (levels?.length === 0) continue;
      models.push({ id: m.id, name: m.display_name, thinking: levels });
    }
  } catch (e) {
    throw explained(e);
  }
  return models;
}
