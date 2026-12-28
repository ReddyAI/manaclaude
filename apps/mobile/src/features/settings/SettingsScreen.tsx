import Constants from 'expo-constants';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Platform, View } from 'react-native';
import type { ColorSlot } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { useWide } from '../../design/components/Columns';
import { IconBadge } from '../../design/components/Decor';
import type { IconName } from '../../design/components/Icon';
import { ListRow } from '../../design/components/ListRow';
import { Private } from '../../design/components/Private';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { ScreenShown } from '../../design/reach';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBackendStatus } from '../../data/backend/status';
import { useSettings } from '../../data/settingsStore';
import { cameFrom, OnTab } from '../../navigation/cameFrom';
import { goTo, goToScreen } from '../../navigation/navigate';
import { SETTINGS_PAGES, settingsPath, type SettingsPage } from '../../navigation/settingsPages';
import { useLock } from '../lock/lock';
import { lockPhone } from '../lock/phone';
import { twoStep } from '../two-step/twoStepApi';
import { aiInUse } from './ai/choice';
import { SettingsSearch } from './find/SettingsSearch';
import { ActivityRow } from './sections/ActivitySection';
import { AiSection } from './sections/AiSection';
import { AppearanceSection } from './sections/AppearanceSection';
import { AssistantsSection } from './sections/AssistantsSection';
import { BackendSection } from './sections/BackendSection';
import { BudgetsSection } from './sections/BudgetsSection';
import { DisplaySection } from './sections/DisplaySection';
import { ExportSection } from './sections/ExportSection';
import { HistoryRows } from './sections/HistorySection';
import { HomeGoalsSection } from './sections/HomeGoalsSection';
import { InstallSection } from './sections/InstallSection';
import { LockSection, lockSummary } from './sections/LockSection';
import { MoneyPoliciesSection } from './sections/MoneyPoliciesSection';
import { OrganizeRows } from './sections/OrganizeSection';
import { ASK_ABOUT_TITLE, ReviewSection } from './sections/ReviewSection';
import { StatusRow } from './sections/StatusSection';
import { TwoStepSection, twoStepSummary } from './sections/TwoStepSection';
import { SettingsPageTitle } from './SettingsRow';

/** What each page shows. Add a section's file under sections/ and put it on its page here. */
const CONTENT: Record<SettingsPage, () => ReactNode> = {
  appearance: () => <AppearanceSection />,
  display: () => (
    <>
      <DisplaySection />
      <HomeGoalsSection />
    </>
  ),
  budgets: () => <BudgetsSection />,
  money: () => <MoneyPoliciesSection />,
  review: () => <ReviewSection />,
  export: () => <ExportSection />,
  lock: () => (
    <Private>
      <LockSection />
    </Private>
  ),
  'two-step': () => (
    <Private>
      <TwoStepSection />
    </Private>
  ),
  ai: () => (
    <Private>
      <AiSection />
      <AssistantsSection />
    </Private>
  ),
  backend: () => (
    <Private>
      <BackendSection />
    </Private>
  ),
};

/**
 * Settings: how the app looks first, then a short list where each row opens
 * its own page. On a wide screen the list stays on the left and the page opens
 * beside it. `/settings/<page>` opens one directly.
 */
export function SettingsScreen({ page }: { page?: SettingsPage }) {
  const wide = useWide();
  const [chosen, setChosen] = useState<SettingsPage>(page ?? 'appearance');
  const [typed, setTyped] = useState('');
  const open = (p: SettingsPage) => goTo(settingsPath(p));
  const wayBack = useWayBack(!wide && !page);

  if (wide)
    return (
      <Screen
        title="Settings"
        tab="settings"
        testID={page ? `screen-settings-${page}` : 'screen-settings'}
      >
        <View style={styles.panes}>
          <View style={styles.list}>
            <SettingsSearch typed={typed} onType={setTyped} onOpen={setChosen}>
              <SettingsList selected={chosen} onOpen={setChosen} />
            </SettingsSearch>
          </View>
          <View style={styles.page}>{CONTENT[chosen]()}</View>
        </View>
      </Screen>
    );

  if (page)
    return (
      <Screen
        title={SETTINGS_PAGES[page]}
        back="/settings"
        backLabel="Back to settings"
        testID={`screen-settings-${page}`}
      >
        <SettingsPageTitle value={SETTINGS_PAGES[page]}>{CONTENT[page]()}</SettingsPageTitle>
      </Screen>
    );

  return (
    <Screen title="Settings" tab="settings" back="/" onBack={wayBack} testID="screen-settings">
      <SettingsSearch typed={typed} onType={setTyped} onOpen={open}>
        <AppearanceSection />
        <SettingsList onOpen={open} />
      </SettingsSearch>
    </Screen>
  );
}

/**
 * From the tab, back to the tab the gear was pressed on, with the phone's own
 * Back too. Undefined where the usual way back is right.
 */
function useWayBack(isList: boolean): (() => void) | undefined {
  const shown = useContext(ScreenShown);
  const asTab = useContext(OnTab) !== null && isList;
  useEffect(() => {
    if (!asTab || !shown || Platform.OS !== 'android') return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      goToTab(cameFrom());
      return true;
    });
    return () => back.remove();
  }, [asTab, shown]);
  return asTab ? () => goToTab(cameFrom()) : undefined;
}
const goToTab = (tab: string) => goToScreen(tab === 'index' ? '/' : `/${tab}`);

function SettingsList({
  selected,
  onOpen,
}: {
  /** The page open beside the list on a wide screen. */
  selected?: SettingsPage;
  onOpen: (page: SettingsPage) => void;
}) {
  const settings = useSettings();
  const ready = isBackendReady(useBackendConfig());
  const status = useBackendStatus();
  const lock = useLock();
  const secondStep = twoStep.use();
  const row = (page: SettingsPage, subtitle: string, icon: IconName, color: ColorSlot) => (
    <ListRow
      title={SETTINGS_PAGES[page]}
      subtitle={subtitle}
      leading={<IconBadge icon={icon} color={color} />}
      onPress={() => onOpen(page)}
      selected={page === selected}
      showChevron={selected === undefined}
      testID={`settings-${page}`}
    />
  );
  const display = row('display', 'Currency and its rate, and what Home shows', 'monitor', 'c1');
  return (
    <>
      {/* On a phone the look is set right above this list. */}
      {selected ? (
        <Section title="The app">
          {row('appearance', 'Look, colours, light or dark, vibrations', 'palette', 'c11')}
          {display}
        </Section>
      ) : null}
      <Section title="Security">
        {lockPhone() ? row('lock', lockSummary(lock), 'lock', 'c2') : null}
        {row('two-step', ready ? twoStepSummary(secondStep) : 'Needs the backend', 'shield', 'c9')}
      </Section>
      <Section title="Money">
        {selected ? null : display}
        {row('budgets', 'Flex groups, rollover', 'chart-pie', 'c4')}
        {row('money', 'What stays out of spending', 'scale', 'c5')}
        {row('review', ASK_ABOUT_TITLE[settings.askAbout ?? 'unclear'], 'circle-check', 'c10')}
      </Section>
      <Section title="Your data">
        <OrganizeRows />
        <HistoryRows />
        <ActivityRow />
        {row('export', 'A spreadsheet, or everything in one file', 'download', 'c8')}
      </Section>
      <Section
        title="Connections"
        foot={
          ready
            ? undefined
            : 'With no backend set, the app shows made-up sample data and nothing leaves this device.'
        }
      >
        {row(
          'backend',
          !ready
            ? 'Not set up yet'
            : status.error
              ? 'Needs a look'
              : status.mode === 'live'
                ? 'Connected to your backend'
                : 'Loading your data',
          'server',
          'c3',
        )}
        {row(
          'ai',
          !ready
            ? 'Needs the backend'
            : settings.aiEnabled
              ? `On, with ${aiInUse(settings)}`
              : 'Off',
          'sparkles',
          'c6',
        )}
        <StatusRow />
      </Section>
      <InstallSection />
      <Text variant="caption" tone="faint" align="center">
        {`Passbook ${Constants.expoConfig?.version ?? ''}`}
      </Text>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  panes: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.space.xl },
  list: { width: theme.size.settingsListWidth, gap: theme.space.md },
  page: { flex: 1, minWidth: 0, maxWidth: theme.size.readableWidth, gap: theme.space.md },
}));
