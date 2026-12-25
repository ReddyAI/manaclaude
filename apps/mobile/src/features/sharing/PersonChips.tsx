import { useState, type ReactNode } from 'react';
import { peopleIn, type Id } from '@manaclaude/shared';
import { Chip } from '../../design/components/Controls';
import { ChipSet } from '../../design/components/Form';
import { VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { useFinanceSelector } from '../../data/store';
import { NewTagField } from '../tags/NewTagField';

/**
 * The people you share costs with, to pick from, and a way to add someone.
 * With nobody there yet the name field is open from the start.
 */
export function PersonChips({
  selected,
  onToggle,
  before,
  testID,
}: {
  selected: readonly Id[];
  onToggle: (person: Id, on: boolean) => void;
  /** Chips that stand before the people, such as "You". */
  before?: ReactNode;
  testID: string;
}) {
  const people = useFinanceSelector((d) => peopleIn(d.tags));
  const [adding, setAdding] = useState(false);
  const open = adding || people.length === 0;
  return (
    <VStack gap="sm">
      <ChipSet>
        {before}
        {people.map((p) => {
          const on = selected.includes(p.id);
          return (
            <Chip
              key={p.id}
              label={p.name}
              selected={on}
              onPress={() => onToggle(p.id, !on)}
              testID={`${testID}-${p.id}`}
            />
          );
        })}
        {open ? null : (
          <Chip
            label="Someone new"
            icon="plus"
            onPress={() => setAdding(true)}
            testID={`${testID}-new`}
          />
        )}
      </ChipSet>
      {open ? (
        <NewTagField
          person
          onMade={(tag) => {
            setAdding(false);
            onToggle(tag.id, true);
          }}
          testID={`${testID}-add`}
        />
      ) : null}
      {people.length === 0 ? (
        <Text variant="caption" tone="muted">
          {"Only a name, kept in your own app. They don't need the app or an account."}
        </Text>
      ) : null}
    </VStack>
  );
}
