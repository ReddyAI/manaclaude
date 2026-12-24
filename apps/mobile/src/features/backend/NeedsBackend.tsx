import { Card } from '../../design/components/Card';
import { EmptyState } from '../../design/components/Decor';
import { goTo } from '../../navigation/navigate';

/**
 * What a page shows while no backend is set: what it needs one for, and a
 * button that opens the page where you set it up.
 */
export function NeedsBackend({ why, testID }: { why: string; testID?: string }) {
  return (
    <Card>
      <EmptyState
        icon="cloud-off"
        title="Set up the backend first"
        message={why}
        actionLabel="Set it up"
        onAction={() => goTo('/settings/backend')}
        actionTestID="needs-backend-open"
        testID={testID}
      />
    </Card>
  );
}
