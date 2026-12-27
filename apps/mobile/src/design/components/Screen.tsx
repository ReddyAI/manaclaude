import { useCallback, useContext, useRef, type ReactElement, type ReactNode } from 'react';
import {
  ScrollView,
  View,
  type RefreshControlProps,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { goBack } from '../../navigation/navigate';
import { OnTab } from '../../navigation/cameFrom';
import { useTabReselect } from '../../navigation/tabReselect';
import { cornerRoom } from '../corner';
import { PageTools, PageTrail } from '../pageTrail';
import { ScrollToView, useScreenLayer } from '../reach';
import { IconButton } from './Button';
import { useWide } from './Columns';
import { Press } from './Press';
import { Text } from './Text';

/** What stays above something that was scrolled to. */
const ABOVE = 80;

export interface ScreenProps {
  title: string;
  subtitle?: string;
  /**
   * Puts a back button left of the title, on every screen opened from another
   * one. The value is where to go when there is nothing to go back to (a
   * screen opened by its address). In a wide browser window the trail above
   * the title ("Accounts / Add account") takes the button's place.
   */
  back?: string;
  /** The tab this screen is, so tapping that tab again scrolls back to the top. */
  tab?: string;
  /** Screen reader label of the back button. */
  backLabel?: string;
  /** Right side of the header: the currency chip and screen actions. */
  actions?: ReactNode;
  children: ReactNode;
  /** false when the screen renders its own list (FlashList). */
  scroll?: boolean;
  /** 'narrow' keeps forms and single-column pages at a readable width on wide screens. */
  width?: 'full' | 'narrow';
  refreshControl?: ReactElement<RefreshControlProps>;
  /** A phone's round button at the bottom right (the cash quick-add button). */
  overlay?: ReactNode;
  /** Nothing floats over the content now: rows are being picked or checked. */
  quiet?: boolean;
  /** What the back button does instead of going back. */
  onBack?: () => void;
  /** Long-press on the title (the dashboard uses it to switch looks). */
  onTitleLongPress?: () => void;
  /** Screen reader hint for the long-press, such as "Long-press to switch the look". */
  titleLongPressHint?: string;
  testID?: string;
}

/**
 * Top-level screen: safe-area padding, the header (back, title, actions) and
 * centred content with a max width on big screens.
 */
export function Screen({
  title,
  subtitle,
  back,
  tab,
  backLabel = 'Back',
  actions,
  children,
  scroll = true,
  width = 'full',
  refreshControl,
  overlay,
  quiet = false,
  onBack,
  onTitleLongPress,
  titleLongPressHint,
  testID,
}: ScreenProps) {
  const root = useRef<ViewInstance>(null);
  useScreenLayer(root, title);
  const tools = useContext(PageTools);
  const onTab = useContext(OnTab) !== null;
  const scroller = useRef<ScrollViewInstance>(null);
  const column = useRef<ViewInstance>(null);
  const scrollTo = useCallback((view: ViewInstance) => {
    if (!column.current) return;
    // Near the top, with what stands above it still in sight.
    view.measureLayout(column.current, (_x, y) =>
      scroller.current?.scrollTo({ y: Math.max(0, y - ABOVE), animated: true }),
    );
  }, []);
  const pageTrail = useContext(PageTrail);
  const wide = useWide();
  const trail = wide && back ? pageTrail : null;
  // Settings and what is opened from it are a step away from the gear already.
  const inSettings = tab === 'settings' || back?.startsWith('/settings');
  const tool = wide ? tools?.header : inSettings ? null : tools?.gear;
  const corner = wide || quiet ? null : tools?.corner;
  useTabReselect(scroll ? tab : undefined, () =>
    scroller.current?.scrollTo({ y: 0, animated: true }),
  );
  const titleText = (
    <>
      {/* With a long-press the pressable wrapper is the header, so the title is not a second one. */}
      <Text
        variant={back ? 'pageTitle' : 'title'}
        accessibilityRole={onTitleLongPress ? undefined : 'header'}
        numberOfLines={1}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text variant="caption" tone="muted" numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </>
  );
  const header = (
    <View style={styles.header}>
      {back && !trail ? (
        <View style={styles.back}>
          <IconButton
            icon="chevron-left"
            accessibilityLabel={backLabel}
            testID="back-action"
            onPress={onBack ?? (() => goBack(back))}
          />
        </View>
      ) : null}
      {onTitleLongPress ? (
        <Press
          style={styles.titleBlock}
          onLongPress={onTitleLongPress}
          accessibilityRole="header"
          accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
          accessibilityHint={titleLongPressHint}
          accessibilityActions={[{ name: 'longpress' }]}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'longpress') onTitleLongPress();
          }}
          testID={testID ? `${testID}-title` : undefined}
        >
          {titleText}
        </Press>
      ) : (
        <View style={styles.titleBlock}>{titleText}</View>
      )}
      {actions || tool ? (
        <View style={styles.actions}>
          {actions}
          {tool}
        </View>
      ) : null}
    </View>
  );
  const narrow = width === 'narrow';
  return (
    <View style={styles.root} testID={testID} ref={root}>
      {scroll ? (
        <ScrollView
          ref={scroller}
          contentContainerStyle={styles.scrollContent(Boolean(overlay) && !wide)}
          refreshControl={refreshControl}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.column(narrow)} ref={column}>
            {trail}
            {header}
            <ScrollToView value={scrollTo}>{children}</ScrollToView>
          </View>
        </ScrollView>
      ) : (
        <View style={styles.fixed}>
          <View style={styles.column(narrow)}>
            {trail}
            {header}
          </View>
          <View style={styles.fill(narrow)}>{children}</View>
        </View>
      )}
      {corner || overlay ? (
        <View style={styles.corner(onTab)} pointerEvents="box-none">
          {corner}
          {overlay}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  // The inset is on the root, so scrolled content never runs under the status bar.
  root: { flex: 1, backgroundColor: theme.colors.canvas, paddingTop: rt.insets.top },
  scrollContent: (twoButtons: boolean) => ({
    paddingTop: theme.space.sm,
    paddingBottom:
      rt.insets.bottom +
      Math.max(theme.size.tabBarHeight + theme.space.xxl, twoButtons ? cornerRoom(theme) : 0),
    alignItems: 'center',
  }),
  // The bar of the tabs keeps clear of the phone's own strip; without it the buttons have to.
  corner: (overBar: boolean) => ({
    position: 'absolute',
    right: theme.space.lg,
    bottom: theme.space.lg + (overBar ? 0 : rt.insets.bottom),
    alignItems: 'center',
    gap: theme.space.md,
  }),
  fixed: { flex: 1, paddingTop: theme.space.sm, alignItems: 'center' },
  column: (narrow: boolean) => ({
    width: '100%',
    maxWidth: narrow ? theme.size.readableWidth : theme.size.maxContentWidth,
    gap: theme.space.md,
    paddingHorizontal: {
      xs: theme.space.lg,
      md: theme.space.xl,
    },
  }),
  fill: (narrow: boolean) => ({
    flex: 1,
    width: '100%',
    maxWidth: narrow ? theme.size.readableWidth : theme.size.maxContentWidth,
  }),
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    minHeight: theme.size.touchTarget + theme.space.sm,
  },
  // Lines the arrow's tip up with the text under it.
  back: { marginLeft: -theme.space.md },
  titleBlock: { flex: 1, gap: theme.space.xxs },
  actions: { flexDirection: 'row', alignItems: 'center', gap: theme.space.xs },
}));
