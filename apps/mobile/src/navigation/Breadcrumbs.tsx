import { router, useSegments, type Href } from 'expo-router';
import { Fragment } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Text } from '../design/components/Text';
import { haptic } from '../design/haptics';
import { breakpoints } from '../design/themes';
import { crumbsFor, type Crumb } from './breadcrumbs';
import { goToTab } from './PushedSidebar';
import { SIDEBAR_LINKS, TABS } from './tabs';
import { Press } from '../design/components/Press';

function follow(crumb: Crumb): void {
  const tab = crumb.tab ? TABS.find((t) => t.name === crumb.tab) : undefined;
  if (tab) {
    goToTab(tab);
    return;
  }
  if (!crumb.href) return;
  haptic('selection');
  // Back to that screen when it is under this one, else open it in this one's place.
  router.dismissTo(crumb.href as Href);
}

/**
 * At desktop width on the web, the trail above the title of a screen opened
 * from a tab ("Accounts / Gift cards and passes / Pass"), the earlier parts as
 * links. `Screen` puts it there, so it lines up with the page. Nothing inside
 * the tabs, on the pages the sidebar lists, or on a phone.
 */
export function Breadcrumbs() {
  const segments = useSegments() as string[];
  const { width } = useWindowDimensions();
  if (Platform.OS !== 'web' || width < breakpoints.md) return null;
  // A page the sidebar lists is one click away already.
  const path = segments.filter((s) => s !== 'index').join('/');
  if (SIDEBAR_LINKS.some((l) => l.id === path)) return null;
  const crumbs = crumbsFor(segments);
  if (crumbs.length < 2) return null;
  return (
    <View style={styles.trail} accessibilityLabel="Breadcrumbs" testID="breadcrumbs">
      {crumbs.map((c, i) => (
        <Fragment key={`${i}-${c.label}`}>
          {i > 0 ? (
            <Text variant="caption" tone="faint">
              /
            </Text>
          ) : null}
          {c.href ? (
            <Press
              onPress={() => follow(c)}
              accessibilityRole="link"
              accessibilityLabel={c.label}
              testID={`crumb-${i}`}
            >
              <Text variant="caption" tone="accent" numberOfLines={1}>
                {c.label}
              </Text>
            </Press>
          ) : (
            <Text variant="caption" tone="muted" numberOfLines={1} testID={`crumb-${i}`}>
              {c.label}
            </Text>
          )}
        </Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  trail: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.space.xs,
    paddingTop: theme.space.sm,
    // The title under it brings its own room.
    marginBottom: -theme.space.md,
  },
}));
