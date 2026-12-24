import { useEffect, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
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
import { breakpoints } from '../themes';
import { IconButton } from './Button';
import { Text } from './Text';

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** Let the content scroll (long lists). */
  scrollable?: boolean;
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

// A plain style object: on web a Unistyles style handed to Gesture Handler's root view is not
// applied, the root collapses to its content height, and the sheet sticks to the top of the screen.
const ROOT_FILL = { flex: 1 } as const;

/**
 * Sheet that slides up from the bottom; drag down or tap outside to close.
 * The drag runs on the UI thread, so it follows the finger even while the
 * screen under it is busy. Centred dialog-style on wide screens.
 */
export function BottomSheet({
  visible,
  onClose,
  title,
  children,
  scrollable = false,
  placement = 'sheet',
  testID,
}: BottomSheetProps) {
  const { theme } = useUnistyles();
  const { width, height } = useWindowDimensions();
  const drawer = placement === 'drawer' && width >= breakpoints.md;
  // Far enough to be off the screen whatever the sheet's height.
  const away = drawer ? theme.size.drawerWidth : height;
  const [mounted, setMounted] = useState(visible);
  // Mount as soon as it should show (derived state, set during render).
  if (visible && !mounted) setMounted(true);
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
  const body =
    scrollable || drawer ? (
      <ScrollView style={styles.scroll(drawer)} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    ) : (
      children
    );

  return (
    <Modal
      transparent
      visible
      animationType="none"
      onRequestClose={onClose}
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
              <View style={drawer ? styles.drawer : styles.sheet} testID={testID}>
                {drawer ? (
                  <View style={styles.drawerHead}>
                    <Text variant="headline" numberOfLines={2} style={styles.drawerTitle}>
                      {title}
                    </Text>
                    <IconButton icon="x" size="sm" accessibilityLabel="Close" onPress={onClose} />
                  </View>
                ) : (
                  <GestureDetector gesture={pan}>
                    <View style={styles.handleArea}>
                      <View style={styles.handle} />
                      {title ? (
                        <Text variant="headline" align="center">
                          {title}
                        </Text>
                      ) : null}
                    </View>
                  </GestureDetector>
                )}
                {body}
              </View>
            </Animated.View>
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  backdropWrap: { ...StyleSheet.absoluteFillObject },
  backdrop: { flex: 1, backgroundColor: theme.colors.overlay },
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
  drawerHead: { flexDirection: 'row', alignItems: 'center', gap: theme.space.md },
  drawerTitle: { flex: 1 },
  sheet: {
    backgroundColor: theme.colors.surfaceRaised,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    borderBottomLeftRadius: { xs: 0, md: theme.radius.xl },
    borderBottomRightRadius: { xs: 0, md: theme.radius.xl },
    paddingBottom: rt.insets.bottom + theme.space.lg,
    paddingHorizontal: theme.space.lg,
    gap: theme.space.md,
    boxShadow: `0px -4px 24px ${theme.colors.shadow}`,
  },
  scroll: (drawer: boolean) => (drawer ? { flex: 1 } : { maxHeight: rt.screen.height * 0.7 }),
  handleArea: {
    alignItems: 'center',
    paddingTop: theme.space.sm,
    paddingBottom: theme.space.xs,
    gap: theme.space.md,
  },
  handle: {
    width: theme.size.sheetHandleWidth,
    height: theme.size.sheetHandleHeight,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.borderStrong,
  },
}));
