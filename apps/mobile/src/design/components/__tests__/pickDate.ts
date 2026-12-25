import { fireEvent, screen } from '@testing-library/react-native';

const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));

/**
 * Picks a date in a `DateField` the way a person does: opens its calendar,
 * goes to the year and the month, and taps the day.
 */
export async function pickDate(testID: string, date: string): Promise<void> {
  await press(testID);
  await press(`${testID}-months`);
  const month = `${testID}-month-${date.slice(0, 7)}`;
  while (!screen.queryByTestId(month)) {
    const [january] = screen.getAllByTestId(new RegExp(`^${testID}-month-\\d{4}-01$`));
    const year = String(january!.props.testID).slice(-7, -3);
    await press(`${testID}-${year < date.slice(0, 4) ? 'next' : 'prev'}`);
  }
  await press(month);
  await press(`${testID}-day-${date}`);
}
