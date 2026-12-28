import { describe, expect, it } from 'vitest';
import { saidToKeep } from '../src';

describe('what is kept of a sentence the assistant was told', () => {
  it('is the sentence, with its amounts, days and names', () => {
    for (const said of [
      'Set the groceries budget to $1,512.50 from 2026-12-01 to 2026-12-31',
      'Move the ₹12,50,000 of 12-28-2026 to my HDFC account ending 4321',
      'Rename it to Café Größe 🫖, please',
      'Split 120 into 40 40 40',
    ])
      expect(saidToKeep(said)).toBe(said);
  });

  it('is nothing when a PIN, a code or a password may stand in it', () => {
    for (const said of [
      'Add a $50 Target gift card, PIN 4815',
      'pin 4815 is for the giftcard',
      'Its code is AQ3B-9KLM2X-XY12',
      'The passcode is four eight one five',
      'My card number is six zero zero six',
      'CVV 123',
      'The password of my bank is Rosebud',
    ])
      expect(saidToKeep(said)).toBeNull();
  });

  it('has no long number in it, however it is written', () => {
    for (const number of ['6006491234567890', '6006 4912 3456 7890', '6006-4912-3456-7890'])
      expect(saidToKeep(`Rename ${number} to Blue, it has $50`)).toBe(
        'Rename ••• to Blue, it has $50',
      );
  });

  it('is its beginning, never with half a number or half an emoji at the end', () => {
    expect(saidToKeep(`${'a'.repeat(299)}🎉🎉`)).toBe(`${'a'.repeat(299)}🎉`);
    expect(saidToKeep(`${'a'.repeat(295)} 6006491234567890`)).not.toContain('6');
  });
});
