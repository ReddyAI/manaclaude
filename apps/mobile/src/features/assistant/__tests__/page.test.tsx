import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { BottomSheet } from '../../../design/components/BottomSheet';
import { Button, IconButton } from '../../../design/components/Button';
import { ListRow } from '../../../design/components/ListRow';
import { Screen } from '../../../design/components/Screen';
import { Text } from '../../../design/components/Text';
import { ScreenShown } from '../../../design/reach';
import { settingsPath, SETTINGS_PAGES, type SettingsPage } from '../../../navigation/settingsPages';
import { findById, readPage } from '../page';
import { placeById, placeNamed, PLACES } from '../places';
import { Root } from './helpers';

jest.mock('react-native/Libraries/Components/View/View', () => ({
  __esModule: true,
  default: 'View',
}));
jest.mock('react-native/Libraries/Text/Text', () => ({ __esModule: true, default: 'Text' }));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));

const lines = () => readPage().text.split('\n');

describe('reading the page', () => {
  it('says what a row says, and what an icon button does', async () => {
    await render(
      <Root>
        <Screen title="Accounts">
          <ListRow
            title="Everyday Checking"
            subtitle="First Bank"
            accessibilityLabel="Everyday Checking, First Bank"
            trailing={<Text>$8,420.17</Text>}
            onPress={jest.fn()}
            testID="row"
          />
          <Text onPress={jest.fn()}>See all</Text>
          <ListRow title="Only to look at" />
          <ListRow title="Hold me" onLongPress={jest.fn()} />
          <IconButton icon="plus" accessibilityLabel="Add account" onPress={jest.fn()} />
          <Button label="Remove account" variant="secondary" onPress={jest.fn()} />
          <Button label="Saving" loading onPress={jest.fn()} />
          <Button label="Next" variant="secondary" disabled onPress={jest.fn()} />
        </Screen>
      </Root>,
    );
    expect(lines()).toEqual([
      'Accounts',
      '[1] button "Everyday Checking | First Bank | $8,420.17"',
      '[2] button "See all"',
      'Only to look at',
      'Hold me',
      '[3] button "Add account"',
      '[4] button "Remove account" (theirs)',
      '[5] button "Saving" (saves) (working)',
      '[6] button "Next" (off for now)',
    ]);
    expect(findById(readPage(), 'row')?.n).toBe(1);
  });

  /** As the router nests them: a stack, whose first page holds the tabs and their bar. */
  const nested = (pushed: boolean) => (
    <Root>
      <View>
        <Text>The sidebar</Text>
        <View>
          <View>
            <View>
              <ScreenShown value={false}>
                <Screen title="Home">
                  <Text>Another tab</Text>
                </Screen>
              </ScreenShown>
            </View>
            <View>
              <Screen title="Budgets">
                <Text>This tab</Text>
              </Screen>
            </View>
            <View>
              <Text>The bar of the tabs</Text>
            </View>
          </View>
          {pushed ? (
            <View>
              <Screen title="Rules">
                <Text>Opened from a tab</Text>
              </Screen>
            </View>
          ) : null}
        </View>
      </View>
    </Root>
  );

  it('leaves out the other tabs, and all of the tabs behind a page opened from one', async () => {
    const page = await render(nested(false));
    expect(readPage()).toMatchObject({ title: 'Budgets', sheet: false });
    expect(lines()).toEqual(['The sidebar', 'Budgets', 'This tab', 'The bar of the tabs']);
    await page.rerender(nested(true));
    expect(readPage()).toMatchObject({ title: 'Rules', sheet: false, drawn: true });
    expect(lines()).toEqual(['The sidebar', 'Rules', 'Opened from a tab']);
  });

  it('knows when there is no page beside the sidebar yet', async () => {
    const page = await render(
      <Root>
        <Text>The sidebar</Text>
      </Root>,
    );
    expect(readPage()).toMatchObject({ text: 'The sidebar', drawn: false });
    await page.rerender(
      <Root>
        <Text>The sidebar</Text>
        <Screen title="Rules">{null}</Screen>
      </Root>,
    );
    expect(readPage()).toMatchObject({ text: 'The sidebar\nRules', drawn: true });
  });

  it('reads only the sheet in front, and the one under it once that is closed', async () => {
    let show: (open: { first: boolean; second: boolean }) => void = () => {};
    function Sheets() {
      const [open, setOpen] = useState({ first: false, second: false });
      show = setOpen;
      return (
        <Screen title="Transactions">
          <Text>A list</Text>
          <BottomSheet visible={open.first} onClose={jest.fn()} title="Shell">
            <Text>The entry</Text>
            <BottomSheet visible={open.second} onClose={jest.fn()} title="Pick a category">
              <Text>Coffee</Text>
            </BottomSheet>
          </BottomSheet>
        </Screen>
      );
    }
    await render(
      <Root>
        <Sheets />
      </Root>,
    );
    await act(() => show({ first: true, second: false }));
    await act(() => show({ first: true, second: true }));
    expect(readPage()).toMatchObject({ title: 'Pick a category', sheet: true });
    expect(lines()).toEqual(['Pick a category', 'Coffee']);
    // Both go on being drawn for a moment while they slide away.
    await act(() => show({ first: true, second: false }));
    expect(screen.getByText('Coffee')).toBeTruthy();
    expect(lines()).toEqual(['Shell', 'The entry']);
    await act(() => show({ first: false, second: false }));
    expect(screen.getByText('The entry')).toBeTruthy();
    expect(lines()).toEqual(['Transactions', 'A list']);
  });

  it('cuts a very long page short and says so', async () => {
    await render(
      <Root>
        <Screen title="Long">
          {Array.from({ length: 300 }, (_, i) => (
            <Text key={i}>{`Line ${i}`}</Text>
          ))}
        </Screen>
      </Root>,
    );
    expect(lines()).toHaveLength(261);
    expect(lines().at(-1)).toBe('(more below)');
  });
});

describe('the pages it can open', () => {
  const app = join(__dirname, '../../../app');
  it.each(PLACES.map((p) => [p.id, p.path] as const))('%s has a page', (_, path) => {
    const page = path.replace('/settings/', '') as SettingsPage;
    const files = [
      `(tabs)${path === '/' ? '/index' : path}.tsx`,
      `${path}.tsx`,
      `${path}/index.tsx`,
      page in SETTINGS_PAGES && path === settingsPath(page) ? 'settings/[page].tsx' : '',
    ].filter(Boolean);
    expect(files.filter((f) => existsSync(join(app, f)))).not.toEqual([]);
  });

  it('knows them by the names you would use', () => {
    expect(placeNamed('my budgets page')?.id).toBe('budgets');
    expect(placeNamed('Investments')?.id).toBe('investments');
    expect(placeNamed('the bills')?.id).toBe('recurring');
    expect(placeNamed('who owes what')?.id).toBe('shared');
    expect(placeNamed('the shell transaction')).toBeUndefined();
  });

  it('has each id and each name once', () => {
    const names = PLACES.flatMap((p) => p.names.map((n) => n.toLowerCase()));
    expect(new Set(names).size).toBe(names.length);
    expect(PLACES.every((p) => placeById(p.id) === p)).toBe(true);
  });
});
