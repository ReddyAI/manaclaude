import { useLocalSearchParams } from 'expo-router';
import { RecapScreen } from '../../features/recaps/RecapScreen';

export default function MonthRecapRoute() {
  const { month } = useLocalSearchParams<{ month?: string }>();
  return <RecapScreen key={month} kind="monthly" month={month} />;
}
