import type { ReactNode } from 'react';
import {
  formatMoney,
  NO_SHARING,
  personOn,
  ruleFor,
  type Id,
  type Transaction,
} from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { Avatar, IconBadge } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import type { Lookups } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { peopleText } from '../transactions/display';
import { stopSharing, takeOffAccount } from './actions';
import { splitText } from './sharing';

function Shared({ children, testID }: { children: ReactNode; testID: string }) {
  return (
    <VStack gap="sm" testID={testID}>
      <Text variant="label" tone="muted">
        Shared
      </Text>
      {children}
    </VStack>
  );
}

/**
 * Who pays what of a purchase you share, on its detail sheet, or whose account
 * the whole of it is on.
 */
export function SharedSection({
  txn,
  lookups,
  onChange,
  onOpenPart,
  onOpenPerson,
}: {
  txn: Transaction;
  lookups: Lookups;
  /** Opens the share sheet. */
  onChange: () => void;
  onOpenPart: (id: Id) => void;
  onOpenPerson: (person: Id) => void;
}) {
  const { sharing = NO_SHARING } = useSettings();
  const purchase = lookups.shared.purchases.get(txn.id);
  const waiting = sharing.waiting.find((w) => w.transactionId === txn.id);
  const personId = personOn(txn);
  const person = personId ? lookups.shared.people.get(personId) : undefined;
  const rule = txn.splitParentId ? null : ruleFor(txn, sharing.rules);
  const stop = (
    <Button
      label="Don't share"
      variant="secondary"
      size="sm"
      onPress={() => {
        haptic('tap');
        stopSharing(txn.id);
      }}
      testID="share-stop"
    />
  );
  const always = rule ? (
    <Text variant="caption" tone="muted" testID="shared-by-rule">
      {rule.on === 'shop'
        ? `Everything from ${rule.match} is shared by itself.`
        : `Everything on ${lookups.accountsById.get(rule.match)?.name ?? 'this account'} is shared by itself.`}
    </Text>
  ) : null;

  if (purchase) {
    const { mine, others } = purchase;
    const [own] = mine;
    return (
      <Shared testID="shared-section">
        <SheetRows>
          {mine.length === 1 && own ? (
            <ListRow
              title="You"
              leading={<Avatar label="You" color="c12" size="sm" />}
              trailing={<MoneyText amount={own.amount} currency={own.currency} />}
              dense
              testID="shared-mine"
            />
          ) : (
            mine.map((part) => {
              const category = part.categoryId
                ? lookups.categoriesById.get(part.categoryId)
                : undefined;
              return (
                <ListRow
                  key={part.id}
                  title={category?.name ?? 'Uncategorized'}
                  subtitle={part.notes ?? undefined}
                  leading={
                    <IconBadge
                      icon={category?.icon ?? 'circle'}
                      color={category?.color ?? 'c12'}
                      size="sm"
                    />
                  }
                  trailing={<MoneyText amount={part.amount} currency={part.currency} />}
                  dense
                  showChevron
                  onPress={() => onOpenPart(part.id)}
                  testID={`split-part-${part.id}`}
                />
              );
            })
          )}
          {others.map(({ person: id, part }) => {
            const tag = lookups.shared.people.get(id);
            return (
              <ListRow
                key={part.id}
                title={tag?.name ?? 'Someone'}
                subtitle={part.notes ?? undefined}
                leading={<Avatar label={tag?.name ?? '?'} color={tag?.color} size="sm" />}
                trailing={<MoneyText amount={part.amount} currency={part.currency} tone="muted" />}
                dense
                showChevron
                onPress={() => onOpenPerson(id)}
                testID={`shared-with-${id}`}
              />
            );
          })}
        </SheetRows>
        {always}
        <HStack gap="sm" wrap>
          {/* Parts of your own with different categories would be lost. */}
          {mine.length > 1 ? null : (
            <Button
              label="Change"
              icon="pencil"
              variant="secondary"
              size="sm"
              onPress={onChange}
              testID="share-change"
            />
          )}
          {stop}
        </HStack>
      </Shared>
    );
  }

  if (person && !txn.splitParentId) {
    const paid = txn.amount > 0;
    const amount = formatMoney(Math.abs(txn.amount), txn.currency);
    return (
      <Shared testID="shared-section">
        <SheetRows>
          <ListRow
            title={paid ? `${person.name} paid you back` : `On ${person.name}'s account`}
            subtitle={paid ? 'Left out of your income' : 'Left out of your spending'}
            leading={<Avatar label={person.name} color={person.color} size="sm" />}
            showChevron
            onPress={() => onOpenPerson(person.id)}
            testID={`shared-with-${person.id}`}
          />
        </SheetRows>
        <HStack gap="sm" wrap>
          <Button
            label={paid ? `Not from ${person.name}` : 'Take it off'}
            variant="secondary"
            size="sm"
            accessibilityLabel={
              paid
                ? `Not from ${person.name}. Count ${amount} as income again.`
                : `Take ${amount} off ${person.name}'s account and count it as spending again.`
            }
            onPress={() => {
              haptic('tap');
              takeOffAccount(txn.id);
            }}
            testID="share-take-off"
          />
        </HStack>
      </Shared>
    );
  }

  if (waiting)
    return (
      <Shared testID="shared-section">
        <Text variant="body" testID="share-waiting">
          {`${splitText(waiting.split, (id) => peopleText([id], lookups))}, as soon as the bank settles it.`}
        </Text>
        {always}
        <HStack gap="sm" wrap>
          <Button
            label="Change"
            icon="pencil"
            variant="secondary"
            size="sm"
            onPress={onChange}
            testID="share-change"
          />
          {stop}
        </HStack>
      </Shared>
    );
  return null;
}
