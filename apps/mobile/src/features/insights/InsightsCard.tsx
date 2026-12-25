import { memo } from 'react';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';
import { IconButton } from '../../design/components/Button';
import { Section } from '../../design/components/Section';
import { haptic } from '../../design/haptics';
import { goTo } from '../../navigation/navigate';
import { putAway } from './actions';
import { InsightRow } from './InsightRow';
import type { Insight } from './insights';

const SHOWN = 2;

/** The first insights, on Home. Nothing on a day with nothing to say. */
export const InsightsCard = memo(function InsightsCard({
  insights,
}: {
  insights: readonly Insight[];
}) {
  if (insights.length === 0) return null;
  return (
    <Section
      title="Insights"
      action={insights.length > SHOWN ? `See all ${insights.length}` : 'See all'}
      onAction={() => goTo('/insights')}
      actionTestID="home-insights-all"
      testID="home-insights"
    >
      {insights.slice(0, SHOWN).map((insight) => (
        <Animated.View key={insight.id} layout={LinearTransition} exiting={FadeOut}>
          <InsightRow insight={insight} button={<PutAway insight={insight} />} />
        </Animated.View>
      ))}
    </Section>
  );
});

export function PutAway({ insight }: { insight: Insight }) {
  return (
    <IconButton
      icon="x"
      size="sm"
      tone="muted"
      accessibilityLabel={`Put away: ${insight.title}`}
      onPress={() => {
        haptic('selection');
        putAway(insight.id);
      }}
      testID={`insight-away-${insight.id}`}
    />
  );
}
