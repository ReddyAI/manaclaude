import {
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { backOnCover, LayerOverlay, useSheetLayer } from '../reach';
import { breakpoints } from '../themes';
import { IconButton } from './Button';
import { Text } from './Text';

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /**
   * Stays in view under the content, which scrolls when it is taller than the
   * screen or the keyboard leaves less room: `SheetActions` with what saves.
   */
  footer?: ReactNode;
  /**
   * 'drawer' slides in from the right on wide screens, so the list it came
   * from stays in view. Phones always get the sheet.
   */
  placement?: 'sheet' | 'drawer';
  testID?: string;
}

/** Dragged down this far, or flicked this fast, a sheet closes. */
const CLOSE_DISTANCE = 120;
const CLOSE_VELOCITY = 900;

/** True for the footer of a sheet whose content is taller than the room it has. */
export const ScrollsUnderFooter = createContext(false);

// A plain style object: on web a Unistyles style handed to Gesture Handler's root view is not
// applied, the root collapses to its content height, and the sheet sticks to the top of the screen.
const ROOT_FILL = { flex: 1 } as const;

/**
 * Sheet that slides up from the bottom; drag down or tap outside to close.
 * The drag runs on the UI thread, so it follows the finger even while the
 * screen under it is busy. On wide screens it is a dialog in the middle, or a
 * drawer on the right, with a close button.
 */
export function BottomSheet({
  visible,
  onClose,
  title,
  children,
  footer,
  placement = 'sheet',
  testID,
}: BottomSheetProps) {
  const { theme } = useUnistyles();
  const { width, height } = useWindowDimensions();
  const wide = width >= breakpoints.md;
  const drawer = placement === 'drawer' && wide;
  // Far enough to be off the screen whatever the sheet's height.
  const away = drawer ? theme.size.drawerWidth : height;
  const [mounted, setMounted] = useState(visible);
  // Mount as soon as it should show (derived state, set during render).
  if (visible && !mounted) setMounted(true);
  const content = useRef<ViewInstance>(null);
  const layer = useSheetLayer(visible, content, title ?? '', onClose);
  const overlay = useContext(LayerOverlay);
  const offset = useSharedValue(away);
  const backdrop = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      // Clamped: a sheet that overshoots shows a gap under itself.
      offset.set(withSpring(0, { ...theme.motion.spring, overshootClamping: true }));
      backdrop.set(withTiming(1, { duration: theme.motion.normal }));
      return undefined;
    }
    backdrop.set(withTiming(0, { duration: theme.motion.normal }));
    offset.set(withTiming(away, { duration: theme.motion.normal }));
    const t = setTimeout(() => setMounted(false), theme.motion.normal);
    return () => clearTimeout(t);
  }, [visible, away, theme.motion, offset, backdrop]);

  const spring = theme.motion.spring;
  const pan = usePanGesture({
    activeOffsetY: 8,
    onUpdate: (e) => {
      'worklet';
      offset.set(Math.max(0, e.translationY));
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > CLOSE_DISTANCE || e.velocityY > CLOSE_VELOCITY) scheduleOnRN(onClose);
      else offset.set(withSpring(0, { ...spring, overshootClamping: true }));
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: drawer ? [{ translateX: offset.get() }] : [{ translateY: offset.get() }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdrop.get() }));

  if (!mounted) return null;

  return (
    <Modal
      transparent
      visible
      animationType="none"
      onRequestClose={() => (backOnCover() ?? onClose)()}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <GestureHandlerRootView style={ROOT_FILL}>
        <Animated.View style={[styles.backdropWrap, backdropStyle]}>
          <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        </Animated.View>
        <KeyboardAvoidingView behavior="padding" style={ROOT_FILL} pointerEvents="box-none">
          <View style={drawer ? styles.anchorRight : styles.anchor} pointerEvents="box-none">
            <Animated.View style={[drawer ? styles.drawerWrap : styles.sheetWrap, sheetStyle]}>
              <SheetContent
                contentRef={content}
                open={visible}
                wide={wide}
                drawer={drawer}
                pan={pan}
                title={title}
                footer={footer}
                onClose={onClose}
                testID={testID}
              >
                {children}
              </SheetContent>
            </Animated.View>
          </View>
        </KeyboardAvoidingView>
        {overlay?.(layer, drawer)}
      </GestureHandlerRootView>
    </Modal>
  );
}

/**
 * What the sheet holds. It stays as it was while the sheet slides away: by
 * then the screen has often let go of the item the sheet was about, and an
 * emptied sheet would shrink on its way out.
 */
const SheetContent = memo(
  function SheetContent({
    contentRef,
    wide,
    drawer,
    pan,
    title,
    footer,
    onClose,
    testID,
    children,
  }: Pick<BottomSheetProps, 'title' | 'footer' | 'onClose' | 'testID' | 'children'> & {
    contentRef: RefObject<ViewInstance | null>;
    open: boolean;
    wide: boolean;
    drawer: boolean;
    pan: ReturnType<typeof usePanGesture>;
  }) {
    const [room, setRoom] = useState(0);
    const [needed, setNeeded] = useState(0);
    return (
      <View style={drawer ? styles.drawer : styles.sheet} testID={testID} ref={contentRef}>
        {wide ? (
          <View style={styles.wideHead}>
            <Text variant="headline" numberOfLines={2} style={styles.wideTitle}>
              {title}
            </Text>
            <IconButton icon="x" size="sm" accessibilityLabel="Close" onPress={onClose} />
          </View>
        ) : (
          <GestureDetector gesture={pan}>
            <View style={styles.handleArea}>
              <View style={styles.handle} />
              {title ? (
                <Text variant="headline" align="center" style={styles.title}>
                  {title}
                </Text>
              ) : null}
            </View>
          </GestureDetector>
        )}
        <ScrollView
          style={styles.scroll(drawer)}
          keyboardShouldPersistTaps="handled"
          onLayout={(e) => setRoom(Math.round(e.nativeEvent.layout.height))}
          onContentSizeChange={(_, height) => setNeeded(Math.round(height))}
        >
          {children}
        </ScrollView>
        <ScrollsUnderFooter.Provider value={room > 0 && needed > room + 1}>
          {footer}
        </ScrollsUnderFooter.Provider>
      </View>
    );
  },
  (_, next) => !next.open,
);

const styles = StyleSheet.create((theme, rt) => ({
  backdropWrap: { ...StyleSheet.absoluteFillObject },
  backdrop: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    // A browser puts the focus here when a sheet opens: a ring around the whole page says nothing.
    outlineStyle: 'solid',
    outlineWidth: 0,
  },
  anchor: {
    flex: 1,
    justifyContent: { xs: 'flex-end', md: 'center' },
    alignItems: 'center',
  },
  anchorRight: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end' },
  sheetWrap: {
    width: '100%',
    maxWidth: { xs: undefined, md: theme.size.sheetMaxWidth },
    maxHeight: '90%',
  },
  drawerWrap: { width: theme.size.drawerWidth, height: '100%' },
  drawer: {
    flex: 1,
    backgroundColor: theme.colors.surfaceRaised,
    borderLeftWidth: theme.size.hairline,
    borderLeftColor: theme.colors.border,
    paddingTop: rt.insets.top + theme.space.lg,
    paddingBottom: rt.insets.bottom + theme.space.lg,
    paddingHorizontal: theme.space.xl,
    gap: theme.space.md,
  },
  wideHead: { flexDirection: 'row', alignItems: 'center', gap: theme.space.md },
  wideTitle: { flex: 1 },
  sheet: {
    // Gives way when the content is taller than the room there is, so the content scrolls.
    flexShrink: 1,
    backgroundColor: theme.colors.surfaceRaised,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    borderBottomLeftRadius: { xs: 0, md: theme.radius.xl },
    borderBottomRightRadius: { xs: 0, md: theme.radius.xl },
    paddingTop: { xs: 0, md: theme.space.lg },
    paddingBottom: rt.insets.bottom + theme.space.lg,
    paddingHorizontal: { xs: theme.space.lg, md: theme.space.xl },
    gap: theme.space.md,
    boxShadow: `0px -4px 24px ${theme.colors.shadow}`,
  },
  // Out to the edges of the sheet, so edge-to-edge rows and focus rings are not cut off.
  scroll: (drawer: boolean) => ({
    flexGrow: drawer ? 1 : 0,
    flexShrink: 1,
    marginHorizontal: { xs: -theme.space.lg, md: -theme.space.xl },
    paddingHorizontal: { xs: theme.space.lg, md: theme.space.xl },
  }),
  handleArea: {
    alignItems: 'center',
    paddingTop: theme.space.sm,
    paddingBottom: theme.space.xs,
    gap: theme.space.md,
  },
  // As wide as the sheet: in a box of its own width Android can wrap the last word out of sight.
  title: { alignSelf: 'stretch' },
  handle: {
    width: theme.size.sheetHandleWidth,
    height: theme.size.sheetHandleHeight,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.borderStrong,
  },
}));
