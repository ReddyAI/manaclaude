import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { Platform, useColorScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { UnistylesRuntime, useUnistyles } from 'react-native-unistyles';
import { applyAppearance } from '../data/appearance';
import { loadSettings, useSettings } from '../data/settingsStore';
import { loadVibration } from '../data/vibration';
import { PageTools, PageTrail, type PageToolSet } from '../design/pageTrail';
import { LayerOverlay, setApp } from '../design/reach';
import { AssistantLayer } from '../features/assistant/AssistantLayer';
import {
  AssistantButton,
  AssistantHost,
  FloatingAssistantButton,
} from '../features/assistant/AssistantSheet';
import { BackendStatusBanner } from '../features/backend/BackendStatusBanner';
import { loadLock } from '../features/lock/lock';
import { LockHost, LockLayer } from '../features/lock/LockLayer';
import {
  AppBoundary,
  AsideBoundary,
  PageBoundary,
  pageLayout,
} from '../features/problems/Boundaries';
import { SettingsButton } from '../features/settings/SettingsButton';
import { ShareKeeper } from '../features/sharing/ShareKeeper';
import { SidebarCashButton } from '../features/transactions/CashQuickAdd';
import { ReceiptShareHandler } from '../features/transactions/ReceiptShareHandler';
import { Breadcrumbs } from '../navigation/Breadcrumbs';
import { PageName } from '../navigation/PageName';
import { PushedSidebar } from '../navigation/PushedSidebar';

/** One element for good, so pages are not drawn again because of it. */
const TRAIL = Platform.OS === 'web' ? <Breadcrumbs /> : null;
const TOOLS: PageToolSet = {
  header: <AssistantButton />,
  gear: <SettingsButton />,
  corner: <FloatingAssistantButton />,
};
const drawOver = (layer: number, drawer?: boolean) => (
  <>
    <AsideBoundary>
      <AssistantLayer layer={layer} drawer={drawer} />
    </AsideBoundary>
    <LockLayer layer={layer} />
  </>
);

SplashScreen.preventAutoHideAsync().catch(() => {});

/** Follows the look, its colours and the light or dark choice, the system's too, once settings are loaded. */
function useAppearance(ready: boolean) {
  const { look, colorScheme, palette } = useSettings();
  const system = useColorScheme();
  useEffect(() => {
    if (ready) applyAppearance({ look, colorScheme, palette }, system);
  }, [ready, look, colorScheme, palette, system]);
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const ready = (fontsLoaded || fontError !== null) && settingsLoaded;
  const { theme } = useUnistyles();

  useEffect(() => {
    // Before the first page is drawn: it isn't drawn twice, and a locked app shows nothing.
    void Promise.allSettled([
      loadSettings().then((saved) => applyAppearance(saved)),
      loadLock(),
      loadVibration(),
    ]).then(() => setSettingsLoaded(true));
  }, []);
  useAppearance(settingsLoaded);
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  useEffect(() => {
    UnistylesRuntime.setRootViewBackgroundColor(theme.colors.canvas);
  }, [theme.colors.canvas]);

  const navTheme = useMemo(() => {
    const base = theme.scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: theme.scheme === 'dark',
      colors: {
        ...base.colors,
        primary: theme.colors.accent,
        background: theme.colors.canvas,
        card: theme.colors.surface,
        text: theme.colors.text,
        border: theme.colors.border,
        notification: theme.colors.spending,
      },
    };
  }, [theme]);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: theme.colors.canvas }}>
      <AppBoundary>
        {/* In a browser only the colours follow a new look by themselves. A new key draws the pages
          again in its sizes; the router keeps you where you were. */}
        <ThemeProvider key={Platform.OS === 'web' ? theme.look : undefined} value={navTheme}>
          <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
          <LayerOverlay value={drawOver}>
            <View style={{ flex: 1, flexDirection: 'row' }} ref={setApp}>
              <AsideBoundary>
                <PushedSidebar action={<SidebarCashButton />} />
              </AsideBoundary>
              <View style={{ flex: 1 }}>
                <PageTrail value={TRAIL}>
                  <PageTools value={TOOLS}>
                    <PageBoundary>
                      <Stack
                        screenLayout={pageLayout}
                        screenOptions={{
                          headerShown: false,
                          contentStyle: { backgroundColor: theme.colors.canvas },
                          // The new screen slides over the old one, which moves aside with it.
                          animation: Platform.OS === 'android' ? 'ios_from_right' : 'default',
                        }}
                      />
                    </PageBoundary>
                  </PageTools>
                </PageTrail>
              </View>
            </View>
            <PageName />
            <AsideBoundary>
              <ReceiptShareHandler />
              <ShareKeeper />
              <BackendStatusBanner />
            </AsideBoundary>
            <AsideBoundary>
              <AssistantHost />
            </AsideBoundary>
            {/* Not one of its own: without the lock the pages would be open. */}
            <LockHost />
          </LayerOverlay>
        </ThemeProvider>
      </AppBoundary>
    </GestureHandlerRootView>
  );
}
