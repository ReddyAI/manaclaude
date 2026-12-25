import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Icon, type IconName } from '../design/components/Icon';
import { Logo } from '../design/components/Logo';
import { PressableRow } from '../design/components/PressableRow';
import { Text } from '../design/components/Text';
import { SIDEBAR_LINKS, TABS, type SidebarLink, type TabDef } from './tabs';

const DAILY = TABS.filter((t) => t.bar);
const WEALTH = TABS.filter((t) => t.name === 'networth');
const END = TABS.filter((t) => t.name === 'settings');

/**
 * The wide-screen sidebar: the daily screens, then the reports, with Settings
 * at the foot. The tab layout shows it beside the tabs, and the root layout
 * beside screens opened from them, so it never goes away at desktop width.
 */
export function Sidebar({
  activeName,
  action,
  onSelect,
  onOpenLink,
}: {
  /** A tab's name, or the id of one of SIDEBAR_LINKS. */
  activeName: string | null;
  /** The one thing to do from anywhere (add cash), under the app's name. */
  action?: ReactNode;
  onSelect: (tab: TabDef) => void;
  onOpenLink: (link: SidebarLink) => void;
}) {
  const tab = (t: TabDef) => (
    <Item
      key={t.name}
      title={t.title}
      icon={t.icon}
      active={t.name === activeName}
      onPress={() => onSelect(t)}
      testID={`tab-${t.name}`}
    />
  );
  return (
    <View style={styles.sidebar} accessibilityRole="tablist">
      <View style={styles.brand}>
        <Logo />
        <Text variant="pageTitle">Passbook</Text>
      </View>
      {action ? <View style={styles.action}>{action}</View> : null}
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.group}>{DAILY.map(tab)}</View>
        <View style={styles.group}>
          <Text variant="caption" tone="faint" style={styles.groupTitle}>
            Reports
          </Text>
          {WEALTH.map(tab)}
          {SIDEBAR_LINKS.map((l) => (
            <Item
              key={l.id}
              title={l.title}
              icon={l.icon}
              active={l.id === activeName}
              onPress={() => onOpenLink(l)}
              testID={`link-${l.id}`}
            />
          ))}
        </View>
      </ScrollView>
      <View style={styles.group}>{END.map(tab)}</View>
    </View>
  );
}

function Item({
  title,
  icon,
  active,
  onPress,
  testID,
}: {
  title: string;
  icon: IconName;
  active: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <PressableRow
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={title}
      onPress={onPress}
      style={styles.item(active)}
      testID={testID}
    >
      <Icon name={icon} size="md" tone={active ? 'default' : 'muted'} />
      <Text variant="bodyStrong" tone={active ? 'default' : 'muted'} numberOfLines={1}>
        {title}
      </Text>
    </PressableRow>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  sidebar: {
    width: theme.size.sidebarWidth,
    backgroundColor: theme.colors.tabBar,
    borderRightWidth: theme.size.hairline,
    borderRightColor: theme.colors.border,
    paddingTop: rt.insets.top + theme.space.xl,
    paddingBottom: rt.insets.bottom + theme.space.lg,
    paddingHorizontal: theme.space.md,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    paddingHorizontal: theme.space.md,
    paddingBottom: theme.space.lg,
  },
  action: { paddingHorizontal: theme.space.xs, paddingBottom: theme.space.lg },
  scroll: { gap: theme.space.lg },
  group: { gap: theme.space.xxs },
  groupTitle: { paddingHorizontal: theme.space.md, paddingBottom: theme.space.xs },
  item: (active: boolean) => ({
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.md,
    minHeight: theme.size.touchTarget,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    ...(active ? { backgroundColor: theme.colors.accentMuted } : {}),
  }),
}));
