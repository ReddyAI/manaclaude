import { SegmentedControl } from '../../design/components/Controls';
import { goReplace } from '../../navigation/navigate';

const PATHS = { week: '/recaps/weekly', month: '/recaps/month', year: '/recaps/year' } as const;

/** Week, month or year, the same on all three pages. */
export function RecapSwitch({ value }: { value: keyof typeof PATHS }) {
  return (
    <SegmentedControl
      accessibilityLabel="Recap type"
      value={value}
      onChange={(next) => goReplace(PATHS[next])}
      options={[
        { value: 'week', label: 'Week' },
        { value: 'month', label: 'Month' },
        { value: 'year', label: 'Year' },
      ]}
    />
  );
}
