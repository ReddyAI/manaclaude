import { router } from 'expo-router';
import { useState } from 'react';
import { Columns } from '../../design/components/Columns';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import { ConnectionsCard } from '../link/ConnectionsCard';
import { CashAccountSheet } from './CashAccountSheet';
import { ManualAccountSheet } from './ManualAccountSheet';

/** How data gets in: the ways to add an account, and your own logins. What else could be linked is on /link. */
export function ConnectionsView() {
  const [adding, setAdding] = useState<'cash' | 'hand' | null>(null);
  return (
    <>
      <Columns
        sideFirst
        side={
          <Section title="Add an account">
            <ListRow
              title="Link a bank, card or broker"
              subtitle="Balances and transactions come in on their own"
              leading={<IconBadge icon="landmark" color="c1" />}
              onPress={() => router.push('/link')}
              showChevron
              testID="add-linked-account"
            />
            <ListRow
              title="Import a statement"
              subtitle="Monefy, Venmo or bank CSV, OFX, QFX, QIF or PDF"
              leading={<IconBadge icon="file-up" color="c5" />}
              onPress={() => router.push('/import')}
              showChevron
              testID="open-import"
            />
            <ListRow
              title="Add a cash account"
              subtitle="A wallet you keep count of"
              leading={<IconBadge icon="wallet" color="c10" />}
              onPress={() => setAdding('cash')}
              showChevron
              testID="add-cash-account"
            />
            <ListRow
              title="Add an account by hand"
              subtitle="A house, a car, a loan or a bank that can't be linked"
              leading={<IconBadge icon="home" color="c7" />}
              onPress={() => setAdding('hand')}
              showChevron
              testID="add-manual-account"
            />
          </Section>
        }
        main={<ConnectionsCard />}
      />
      <CashAccountSheet visible={adding === 'cash'} onClose={() => setAdding(null)} />
      <ManualAccountSheet visible={adding === 'hand'} onClose={() => setAdding(null)} />
    </>
  );
}
