import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import { DateField, type DateFieldProps } from '../DateField';
import { AmountField } from '../Form';
import { pickDate } from './pickDate';

jest.mock('../../haptics', () => ({ ...jest.requireActual('../../haptics'), haptic: jest.fn() }));

// The tests' clock stands at 5 November 2026.
const onChange = jest.fn();
function Field({ start, ...rest }: { start: string } & Partial<DateFieldProps>) {
  const [value, setValue] = useState(start);
  return (
    <DateField
      label="Date"
      testID="when"
      {...rest}
      value={value}
      onChange={(d) => {
        onChange(d);
        setValue(d);
      }}
    />
  );
}

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const gone = () =>
  waitFor(() => expect(screen.queryByTestId('when-calendar')).toBeNull(), { timeout: 3000 });

describe('DateField', () => {
  beforeEach(() => onChange.mockClear());

  it('says the date in words and opens the calendar on its month', async () => {
    await render(<Field start="2026-02-14" />);
    expect(screen.getByTestId('when')).toHaveTextContent(/Sat, Feb 14, 2026/);
    expect(screen.queryByTestId('when-calendar')).toBeNull();
    await press('when');
    expect(screen.getByTestId('when-months')).toHaveTextContent('February 2026');
    expect(screen.getByTestId('when-day-2026-02-14').props.accessibilityState.selected).toBe(true);
    // February has 28 days this year and no day of another month is offered.
    expect(screen.getAllByTestId(/^when-day-/)).toHaveLength(28);
  });

  it('picks the tapped day and closes', async () => {
    await render(<Field start="2026-02-14" />);
    await press('when');
    await press('when-next');
    expect(screen.getByTestId('when-months')).toHaveTextContent('March 2026');
    await press('when-day-2026-03-31');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2026-03-31');
    await gone();
    expect(screen.getByTestId('when')).toHaveTextContent(/Tue, Mar 31, 2026/);
  });

  it('goes back over New Year, and far away by year and month', async () => {
    await render(<Field start="2026-01-10" />);
    await press('when');
    await press('when-prev');
    expect(screen.getByTestId('when-months')).toHaveTextContent('December 2025');
    await press('when-months');
    expect(screen.getByTestId('when-months')).toHaveTextContent('2025');
    await press('when-prev');
    await press('when-prev');
    await press('when-month-2023-06');
    expect(screen.getByTestId('when-months')).toHaveTextContent('June 2023');
    await press('when-day-2023-06-30');
    expect(onChange).toHaveBeenCalledWith('2023-06-30');
  });

  it('starts at this month while there is no date, and Today picks today', async () => {
    await render(<Field start="" optional />);
    expect(screen.getByTestId('when')).toHaveTextContent(/No date/);
    await press('when');
    expect(screen.getByTestId('when-months')).toHaveTextContent('November 2026');
    // Nothing to clear yet.
    expect(screen.queryByTestId('when-clear')).toBeNull();
    await press('when-today');
    expect(onChange).toHaveBeenCalledWith('2026-11-05');
  });

  it('empties an optional date, and never a required one', async () => {
    const view = await render(<Field start="2026-11-20" optional none="Never" />);
    await press('when');
    expect(screen.getByTestId('when-clear')).toHaveTextContent('Never');
    await press('when-clear');
    expect(onChange).toHaveBeenCalledWith('');
    await gone();
    expect(screen.getByTestId('when')).toHaveTextContent(/Never/);
    await view.unmount();
    await render(<Field start="2026-11-20" />);
    await press('when');
    expect(screen.queryByTestId('when-clear')).toBeNull();
  });

  it('starts at the picked date each time it opens', async () => {
    await render(<Field start="2026-02-14" />);
    await press('when');
    await press('when-next');
    await press('when-next');
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Close'));
    });
    await gone();
    await press('when');
    expect(screen.getByTestId('when-months')).toHaveTextContent('February 2026');
  });

  it('takes no day after the last one that makes sense', async () => {
    await render(<Field start="2026-11-04" max="2026-11-05" />);
    await press('when');
    expect(screen.getByTestId('when-day-2026-11-06').props.accessibilityState.disabled).toBe(true);
    await press('when-day-2026-11-06');
    expect(onChange).not.toHaveBeenCalled();
    await press('when-day-2026-11-05');
    expect(onChange).toHaveBeenCalledWith('2026-11-05');
  });

  it('does not open while the form is locked', async () => {
    await render(<Field start="2026-02-14" disabled />);
    await press('when');
    expect(screen.queryByTestId('when-calendar')).toBeNull();
  });

  it('is what the other tests pick dates with', async () => {
    await render(<Field start="2026-11-05" />);
    await pickDate('when', '2031-01-01');
    expect(onChange).toHaveBeenCalledWith('2031-01-01');
  });
});

describe('AmountField', () => {
  const field = (currency: string, onCurrency = jest.fn()) => (
    <AmountField
      label="Target"
      value="12"
      onChangeText={() => {}}
      currency={currency}
      onCurrency={onCurrency}
      testID="amount"
    />
  );

  it('switches the currency from inside the field', async () => {
    const onCurrency = jest.fn();
    await render(field('USD', onCurrency));
    expect(screen.getByLabelText('USD').props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByLabelText('INR'));
    expect(onCurrency).toHaveBeenCalledWith('INR');
  });

  it('keeps a third currency something is already in', async () => {
    await render(field('CHF'));
    expect(screen.getByLabelText('CHF').props.accessibilityState.selected).toBe(true);
    expect(screen.getByLabelText('USD').props.accessibilityState.selected).toBe(false);
  });
});
