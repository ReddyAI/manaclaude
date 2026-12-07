import { Pressable, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Icon } from '../design/components/Icon';
import { Text } from '../design/components/Text';
import { TABS, type TabDef } from './tabs';

/**
 * The wide-screen sidebar: every main screen, the current one marked. The tab
 * layout shows it beside the tabs, and the root layout beside screens opened
 * from them, so it never goes away at desktop width.
 */
export function Sidebar({
  activeName,
  onSelect,
}: {
  activeName: string | null;
  onSelect: (tab: TabDef) => void;
}) {
  return (
    <View style={styles.sidebar} accessibilityRole="tablist">
      <Text variant="headline" style={styles.brand}>
        Billionaire
      </Text>
      {TABS.map((tab) => {
        const active = tab.name === activeName;
        return (
          <Pressable
            key={tab.name}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={tab.title}
            onPress={() => onSelect(tab)}
            style={styles.sideItem(active)}
            testID={`tab-${tab.name}`}
          >
            <Icon name={tab.icon} size="md" tone={active ? 'default' : 'muted'} />
            <Text variant="bodyStrong" tone={active ? 'default' : 'muted'}>
              {tab.title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  sidebar: {
    width: theme.size.sidebarWidth,
    backgroundColor: theme.colors.tabBar,
    borderRightWidth: theme.size.hairline,
    borderRightColor: theme.colors.border,
    paddingTop: rt.insets.top + theme.space.xl,
    paddingHorizontal: theme.space.md,
    gap: theme.space.xxs,
  },
  brand: { paddingHorizontal: theme.space.md, paddingBottom: theme.space.lg },
  sideItem: (active: boolean) => ({
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.md,
    minHeight: theme.size.touchTarget,
    borderRadius: theme.radius.md,
    backgroundColor: active ? theme.colors.accentMuted : 'transparent',
  }),
}));
