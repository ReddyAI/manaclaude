import { useState } from 'react';
import { AI_SERVICE_NAMES, aiModelName, type AiModelsResponse } from '@manaclaude/shared';
import { BottomSheet } from '../../../design/components/BottomSheet';
import { Button } from '../../../design/components/Button';
import { TextField } from '../../../design/components/Controls';
import { VStack } from '../../../design/components/Layout';
import { ListRow } from '../../../design/components/ListRow';
import { SheetRows } from '../../../design/components/SheetActions';
import { Text } from '../../../design/components/Text';

/** Rows shown at once. A service that sells everyone's models can have hundreds. */
const SHOWN = 30;
/** From here on, typing finds one faster than looking. */
const MANY = 12;

/** The models a service offers your key, the usual one first, and a field for one that isn't listed. */
export function ModelSheet({
  offer,
  error,
  provider,
  picked,
  visible,
  onPick,
  onClose,
}: {
  offer: AiModelsResponse | null;
  /** Why there is no list. */
  error: string | null;
  provider: AiModelsResponse['provider'];
  /** The id you picked; undefined while it is left to the app. */
  picked: string | undefined;
  visible: boolean;
  /** undefined: back to the usual one. */
  onPick: (id: string | undefined) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const models = offer?.models ?? [];
  const typed = text.trim();
  const usual = models.find((m) => m.id === offer?.usual);
  const usualId = usual?.id ?? (provider === 'openai_compatible' ? undefined : offer?.usual);
  const has = (id: string) => models.some((m) => m.id === id);
  const wanted = typed.toLowerCase();
  const found = models.filter(
    (m) => m !== usual && `${m.name} ${m.id}`.toLowerCase().includes(wanted),
  );
  const shown = found.slice(0, SHOWN);
  const pick = (id: string | undefined) => {
    onPick(id);
    setText('');
    onClose();
  };
  const row = (id: string, name: string, note: string | undefined, value: string | undefined) => (
    <ListRow
      key={id}
      title={name}
      subtitle={note ?? (name === id ? undefined : id)}
      chosen={picked === value}
      onPress={() => pick(value)}
      testID={`ai-model-${id}`}
    />
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={() => {
        setText('');
        onClose();
      }}
      title={provider === 'openai_compatible' ? 'Model' : `Model for ${AI_SERVICE_NAMES[provider]}`}
      testID="ai-model-sheet"
    >
      <VStack gap="md">
        {provider === 'workers_ai' ? (
          <Text variant="body" tone="muted">
            These cost nothing, up to the amount Cloudflare gives away each day. Photos of receipts
            always go to one that can see.
          </Text>
        ) : null}
        {models.length > MANY ? (
          <TextField
            icon="search"
            value={text}
            onChangeText={setText}
            placeholder="Find a model, or type its id"
            accessibilityLabel="Find a model"
            autoCapitalize="none"
            autoCorrect={false}
            testID="ai-model-text"
          />
        ) : null}
        <SheetRows>
          {usualId && !wanted
            ? row(
                usualId,
                usual?.name ?? aiModelName(usualId),
                'The usual one. Follows the app when a better one comes out',
                undefined,
              )
            : null}
          {picked && picked !== usualId && !has(picked) && !wanted
            ? row(picked, aiModelName(picked), "Yours, though it isn't on the list", picked)
            : null}
          {shown.map((m) => row(m.id, m.name, m.note, m.id))}
        </SheetRows>
        {error ? (
          <Text variant="caption" tone="danger">
            {`The list could not be loaded. ${error}`}
          </Text>
        ) : null}
        {found.length > shown.length ? (
          <Text variant="caption" tone="muted">
            {`${found.length - shown.length} more. Type a part of the name to find one.`}
          </Text>
        ) : null}
        {offer && models.length <= MANY ? (
          <TextField
            label="Another one"
            value={text}
            onChangeText={setText}
            placeholder="Its id, as the service writes it"
            autoCapitalize="none"
            autoCorrect={false}
            testID="ai-model-text"
          />
        ) : null}
        {typed && !has(typed) ? (
          <Button
            label={`Use ${typed}`}
            variant="secondary"
            onPress={() => pick(typed)}
            fullWidth
            testID="ai-model-typed"
          />
        ) : null}
      </VStack>
    </BottomSheet>
  );
}
