import { describe, expect, it } from 'vitest';
import { aiModelName, levelFor } from '../src';

describe('the name of a model', () => {
  it.each([
    ['claude-opus-5-6', 'Claude Opus 5.6'],
    ['claude-sonnet-5', 'Claude Sonnet 5'],
    ['gpt-6.2-sol', 'GPT-6.2 Sol'],
    ['gpt-5.4-mini', 'GPT-5.4 mini'],
    ['gemini-3.6-flash', 'Gemini 3.6 Flash'],
    ['gemini-flash-latest', 'Gemini Flash Latest'],
    ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', 'Llama 3.3 70B'],
    ['@cf/meta/llama-4-scout-17b-16e-instruct', 'Llama 4 Scout'],
    ['@cf/openai/gpt-oss-120b', 'gpt-oss-120b'],
    ['@cf/qwen/qwen3.8-27b', 'Qwen 3.8 27B'],
    ['@cf/google/gemma-4-26b-a4b-it', 'Gemma 4 26B'],
    ['@cf/zai-org/glm-4.7-flash', 'GLM 4.7 Flash'],
    ['@cf/cloudflare/clef-2', '@cf/cloudflare/clef-2'],
    // Not a shape it knows: as the service writes it.
    ['maker/model-7b', 'maker/model-7b'],
  ])('%s is %s', (id, name) => {
    expect(aiModelName(id)).toBe(name);
  });
});

describe('the level of thinking', () => {
  it('is the wanted one, the next lower one, or the lowest there is', () => {
    expect(levelFor(['low', 'medium', 'xhigh'], 'medium')).toBe('medium');
    expect(levelFor(['low', 'medium', 'xhigh'], 'high')).toBe('medium');
    expect(levelFor(['high'], 'low')).toBe('high');
    expect(levelFor([], 'low')).toBeUndefined();
  });
});
