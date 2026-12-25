import { describe, expect, it } from 'vitest';
import { aiModelName } from '../src';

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
    // Not a shape it knows: as the service writes it.
    ['maker/model-7b', 'maker/model-7b'],
  ])('%s is %s', (id, name) => {
    expect(aiModelName(id)).toBe(name);
  });
});
