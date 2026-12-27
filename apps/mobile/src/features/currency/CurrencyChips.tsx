import { useState } from 'react';
import { KNOWN_CURRENCIES, type CurrencyCode } from '@manaclaude/shared';
import { Chip } from '../../design/components/Controls';
import { ChipSet } from '../../design/components/Form';

const FIRST: readonly CurrencyCode[] = ['USD', 'INR'];

/** The currency something is in: dollars or rupees, and every other one behind "Other". */
export function CurrencyChips({
  value,
  onChange,
  testID,
}: {
  value: CurrencyCode;
  onChange: (currency: CurrencyCode) => void;
  /** Each chip's is this with its code at the end. */
  testID: string;
}) {
  const [all, setAll] = useState(false);
  const others = KNOWN_CURRENCIES.map((c) => c.code).filter((c) => !FIRST.includes(c));
  const shown = all ? [...FIRST, ...others] : FIRST;
  // One that is picked stays in sight, even one the app has no name for.
  const chips = shown.includes(value) ? shown : [...shown, value];
  return (
    <ChipSet>
      {chips.map((c) => (
        <Chip
          key={c}
          label={c}
          selected={value === c}
          onPress={() => onChange(c)}
          testID={`${testID}-${c}`}
        />
      ))}
      {all ? null : (
        <Chip
          label="Other"
          accessibilityLabel="Other currencies"
          onPress={() => setAll(true)}
          testID={`${testID}-other`}
        />
      )}
    </ChipSet>
  );
}
