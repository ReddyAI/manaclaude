import type { ReactNode } from 'react';
import { TextField } from '../../../design/components/Controls';
import { IconButton } from '../../../design/components/Button';
import { ListRow } from '../../../design/components/ListRow';
import { Section } from '../../../design/components/Section';
import { Text } from '../../../design/components/Text';
import { goTo } from '../../../navigation/navigate';
import type { SettingsPage } from '../../../navigation/settingsPages';
import { showSetting } from './found';
import { searchSettings, type Findable } from './search';

/** The search field at the top of Settings, and what it finds in place of the list under it. */
export function SettingsSearch({
  typed,
  onType,
  onOpen,
  children,
}: {
  typed: string;
  onType: (text: string) => void;
  onOpen: (page: SettingsPage) => void;
  /** The list, while nothing is typed. */
  children: ReactNode;
}) {
  const wanted = typed.trim();
  const found = searchSettings(wanted);
  const open = ({ page, path, setting }: Findable) => {
    if (page) onOpen(page);
    else goTo(path);
    if (setting) showSetting(setting);
  };
  return (
    <>
      <TextField
        icon="search"
        placeholder="Search settings"
        value={typed}
        onChangeText={onType}
        onSubmitEditing={() => found[0] && open(found[0])}
        accessibilityLabel="Search settings"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        trailing={
          typed ? (
            <IconButton
              icon="x"
              size="sm"
              accessibilityLabel="Clear the search"
              onPress={() => onType('')}
              testID="settings-search-clear"
            />
          ) : undefined
        }
        testID="settings-search"
      />
      {wanted === '' ? (
        children
      ) : found.length === 0 ? (
        <Section padded>
          <Text variant="body" tone="muted" testID="settings-search-none">
            {`Nothing in Settings is called "${wanted}". Try another word.`}
          </Text>
        </Section>
      ) : (
        <Section testID="settings-search-found">
          {found.map((f) => (
            <ListRow
              key={f.key}
              title={f.name}
              subtitle={f.line}
              onPress={() => open(f)}
              showChevron
              testID={`settings-found-${f.key}`}
            />
          ))}
        </Section>
      )}
    </>
  );
}
