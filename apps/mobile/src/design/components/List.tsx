import {
  FlashList,
  type FlashListProps,
  type FlashListRef,
  type ListRenderItemInfo,
} from '@shopify/flash-list';
import { useCallback, useMemo, type Ref } from 'react';
import { View, type LayoutChangeEvent, type ViewInstance, type ViewProps } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { cornerRoom } from '../corner';

/**
 * The view around each row. A row's size can arrive just after the list got
 * shorter, such as while you type in a search box, and FlashList throws when
 * it looks up a row that is gone. What is left is measured again anyway, so
 * that size is dropped.
 */
export function ListCell({ onLayout, ...rest }: ViewProps & { ref?: Ref<ViewInstance> }) {
  const measured = useCallback(
    (event: LayoutChangeEvent) => {
      try {
        onLayout?.(event);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('index out of bounds'))
          throw error;
      }
    },
    [onLayout],
  );
  return <View {...rest} onLayout={measured} />;
}

type ItemType<Item> = NonNullable<FlashListProps<Item>['getItemType']>;
type RenderItem<Item> = NonNullable<FlashListProps<Item>['renderItem']>;

/**
 * Every long list in the app: FlashList, with rows that may go away at any
 * moment. While it draws a list that got shorter, FlashList can still ask
 * about a row past the new end, with no item to go with it. Those questions
 * are answered here, so no list has to expect them.
 */
export function List<Item>({
  keyExtractor,
  getItemType,
  renderItem,
  room,
  ...rest
}: Omit<FlashListProps<Item>, 'contentContainerStyle'> & {
  ref?: Ref<FlashListRef<Item>>;
  /** Empty room below the last row, so it scrolls clear of what floats there: the round buttons, or only the AI's. */
  room?: 'corner' | 'page';
}) {
  const { theme, rt } = useUnistyles();
  const below =
    room &&
    rt.insets.bottom +
      (room === 'corner' ? cornerRoom(theme) : theme.size.tabBarHeight + theme.space.xxl);
  const key = useMemo(
    () =>
      keyExtractor &&
      ((item: Item | undefined, index: number) =>
        item === undefined ? `gone-${index}` : keyExtractor(item, index)),
    [keyExtractor],
  );
  const type = useMemo(
    () =>
      getItemType &&
      ((item: Item | undefined, ...more: [number, unknown?]) =>
        item === undefined ? undefined : getItemType(item, ...more)),
    [getItemType],
  );
  const row = useMemo(
    () =>
      renderItem &&
      ((info: ListRenderItemInfo<Item | undefined>) =>
        info.item === undefined ? null : renderItem(info as ListRenderItemInfo<Item>)),
    [renderItem],
  );
  return (
    <FlashList
      CellRendererComponent={ListCell}
      {...rest}
      // A plain object: a style of ours says nothing to FlashList in a browser.
      contentContainerStyle={below === undefined ? undefined : { paddingBottom: below }}
      keyExtractor={key}
      getItemType={type as ItemType<Item> | undefined}
      renderItem={row as RenderItem<Item> | undefined}
    />
  );
}
