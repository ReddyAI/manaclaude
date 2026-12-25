import { View } from 'react-native';
import { formatMoney, type CurrencyCode, type Id, type MinorUnits } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { Avatar } from '../../design/components/Decor';
import { FormGroup } from '../../design/components/Form';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { useLookups } from '../../data/selectors';
import {
  ME,
  shareParts,
  switchShareBy,
  type ResolvedShare,
  type ShareBy,
  type ShareDraft,
} from './draft';
import { PersonChips } from './PersonChips';

const WAYS: { value: ShareBy; label: string }[] = [
  { value: 'equal', label: 'Equally' },
  { value: 'percent', label: 'Percent' },
  { value: 'amount', label: 'Amounts' },
];

/** The size of the whole where there is no amount yet, so a part of it reads as hundredths of a percent. */
export const WHOLE = 100_00;

const percent = (size: MinorUnits, whole: MinorUnits) =>
  `${Math.round((size / whole) * 1000) / 10}%`;

/** Who a cost is for, and how much of it each pays. */
export function ShareFields({
  draft,
  onChange,
  share,
  money = null,
}: {
  draft: ShareDraft;
  onChange: (draft: ShareDraft) => void;
  /** The draft worked out with `resolveShare`, over `money` or over WHOLE. */
  share: ResolvedShare;
  /** The purchase; null for a standing choice, which is in shares of whatever comes. */
  money?: { amount: MinorUnits; currency: CurrencyCode } | null;
}) {
  const { people } = useLookups().shared;
  const whole = money ? Math.abs(money.amount) : WHOLE;
  const nameOf = (part: string) =>
    part === ME ? 'You' : (people.get(part as Id)?.name ?? 'Someone');
  const weights = share.split
    ? [...(draft.me ? [share.split.mine] : []), ...share.split.others.map((o) => o.weight)]
    : [];
  const allWeights = weights.reduce((sum, w) => sum + w, 0);
  // One person alone pays all of it: there is nothing to divide.
  const divided = draft.people.length > 0 && (draft.me || draft.people.length > 1);
  return (
    <>
      <FormGroup label="Who is it for?">
        <PersonChips
          selected={draft.people}
          onToggle={(person, on) =>
            onChange({
              ...draft,
              people: on
                ? [...draft.people.filter((p) => p !== person), person]
                : draft.people.filter((p) => p !== person),
            })
          }
          before={
            <Chip
              label="You"
              selected={draft.me}
              onPress={() => onChange({ ...draft, me: !draft.me })}
              testID="share-with-me"
            />
          }
          testID="share-with"
        />
      </FormGroup>
      {divided ? (
        <>
          <SegmentedControl
            accessibilityLabel="How to divide it"
            value={draft.by}
            onChange={(by) => onChange(switchShareBy(whole, money?.currency ?? 'USD', draft, by))}
            options={money ? WAYS : WAYS.filter((w) => w.value !== 'amount')}
          />
          <VStack gap="sm">
            {shareParts(draft).map((part, i) => {
              const name = nameOf(part);
              const size = share.sizes.get(part) ?? null;
              const pays =
                size === null
                  ? null
                  : money
                    ? formatMoney(size, money.currency)
                    : percent(size, whole);
              return (
                <HStack key={part} gap="md" testID={`share-part-${part}`}>
                  <Avatar label={name} color={people.get(part)?.color ?? 'c12'} size="sm" />
                  <Text variant="bodyStrong" numberOfLines={1} style={styles.name}>
                    {name}
                  </Text>
                  {/* In amounts the field itself says it. */}
                  {pays && (draft.by === 'equal' || (draft.by === 'percent' && money)) ? (
                    <Text
                      variant={draft.by === 'equal' ? 'bodyStrong' : 'caption'}
                      tone={draft.by === 'equal' ? 'default' : 'muted'}
                      numeric
                      testID={`share-gets-${part}`}
                    >
                      {pays}
                    </Text>
                  ) : null}
                  {draft.by === 'equal' ? null : (
                    <View style={styles.size}>
                      <TextField
                        value={draft.texts[part] ?? ''}
                        onChangeText={(text) =>
                          onChange({ ...draft, texts: { ...draft.texts, [part]: text } })
                        }
                        keyboardType="decimal-pad"
                        placeholder={
                          draft.by === 'amount'
                            ? (pays ?? 'Amount')
                            : allWeights > 0
                              ? percent(weights[i] ?? 0, allWeights)
                              : 'Percent'
                        }
                        accessibilityLabel={
                          draft.by === 'amount' ? `Amount for ${name}` : `Percent for ${name}`
                        }
                        testID={`share-size-${part}`}
                      />
                    </View>
                  )}
                </HStack>
              );
            })}
          </VStack>
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  name: { flex: 1 },
  size: { width: theme.size.currencySwitchWidth },
}));
