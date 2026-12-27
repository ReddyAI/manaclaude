import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { CurrencyChips } from '../CurrencyChips';

function Picker({ start }: { start: string }) {
  const [value, setValue] = useState(start);
  return <CurrencyChips value={value} onChange={setValue} testID="pick" />;
}
const shown = () =>
  screen.getAllByTestId(/^pick-/).map((c) => String(c.props.testID).slice('pick-'.length));

it('offers dollars and rupees, and the others behind Other', async () => {
  await render(<Picker start="INR" />);
  expect(shown()).toEqual(['USD', 'INR', 'other']);
  await fireEvent.press(screen.getByTestId('pick-other'));
  expect(shown().slice(0, 3)).toEqual(['USD', 'INR', 'EUR']);
  expect(shown()).not.toContain('other');
  await fireEvent.press(screen.getByTestId('pick-EUR'));
  expect(screen.getByTestId('pick-EUR').props.accessibilityState).toMatchObject({ selected: true });
});

it('keeps a third one in sight that something is in already', async () => {
  await render(<Picker start="THB" />);
  expect(shown()).toEqual(['USD', 'INR', 'THB', 'other']);
});
