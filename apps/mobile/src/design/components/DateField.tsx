import { useState } from 'react';
import { Keyboard, View } from 'react-native';
import {
  addMonthsToMonth,
  formatDayHeader,
  formatFullDate,
  formatMonth,
  formatMonthShort,
  monthOf,
  monthWeeks,
  todayLocal,
  type LocalDate,
  type YearMonth,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { haptic } from '../haptics';
import { useOpened } from '../useOpened';
import { BottomSheet } from './BottomSheet';
import { Button, IconButton } from './Button';
import { FieldFrame } from './Controls';
import { Icon } from './Icon';
import { Press } from './Press';
import { PressableScale } from './PressableScale';
import { SheetActions } from './SheetActions';
import { Text } from './Text';

const REAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTHS_IN_ROW = 3;

export interface DateFieldProps {
  label: string;
  /** "YYYY-MM-DD", or '' while there is none. */
  value: string;
  onChange: (date: string) => void;
  /** Can be left empty, with a button to empty it again. */
  optional?: boolean;
  /** What the field says while it is empty. */
  none?: string;
  /** The last day that can be picked, such as today for something that has happened. */
  max?: LocalDate;
  /** Says Today and Yesterday, and leaves this year out, for something that just happened. */
  recent?: boolean;
  error?: string;
  disabled?: boolean;
  /** Names the calendar too: `<testID>-day-2026-12-24`, `-prev`, `-next`, `-months`, `-today`, `-clear`. */
  testID: string;
}

/**
 * A date, in words. Tapping it opens a calendar, and tapping a day picks it
 * and closes the calendar, so no one ever types a date.
 */
export function DateField({
  label,
  value,
  onChange,
  optional = false,
  none = optional ? 'No date' : 'Pick a date',
  max,
  recent = false,
  error,
  disabled = false,
  testID,
}: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const opened = useOpened(open);
  const today = todayLocal();
  const words = (date: string) => (recent ? formatDayHeader(date, today) : formatFullDate(date));
  const shown = REAL_DATE.test(value) ? words(value) : value || none;
  const pick = (date: string) => {
    haptic('selection');
    onChange(date);
    setOpen(false);
  };
  return (
    <>
      <PressableScale
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        accessibilityLabel={`${label}: ${shown}`}
        accessibilityHint="Opens a calendar"
        accessibilityState={{ disabled }}
        testID={testID}
        reach={{
          kind: 'date',
          label,
          value,
          type: (text) => {
            const date = text.trim();
            if (REAL_DATE.test(date) ? max === undefined || date <= max : optional && !date)
              onChange(date);
          },
        }}
      >
        <FieldFrame label={label} error={error}>
          <View style={styles.value}>
            <Text variant="body" tone={value ? 'default' : 'muted'} numberOfLines={1}>
              {shown}
            </Text>
          </View>
          <Icon name="calendar" size="sm" tone="muted" />
        </FieldFrame>
      </PressableScale>
      {opened ? (
        <BottomSheet
          visible={open}
          onClose={() => setOpen(false)}
          title={label.replace(' (optional)', '')}
          footer={
            <SheetActions
              aside={
                optional && value ? (
                  <Button
                    label={none}
                    variant="secondary"
                    onPress={() => pick('')}
                    testID={`${testID}-clear`}
                  />
                ) : null
              }
            >
              <Button
                label="Today"
                variant="secondary"
                disabled={max !== undefined && today > max}
                onPress={() => pick(today)}
                fullWidth
                testID={`${testID}-today`}
              />
            </SheetActions>
          }
          testID={`${testID}-calendar`}
        >
          <Calendar value={value} today={today} max={max} onPick={pick} testID={testID} />
        </BottomSheet>
      ) : null}
    </>
  );
}

/** One month, with arrows to the ones around it. The month's name opens a year of months. */
function Calendar({
  value,
  today,
  max,
  onPick,
  testID,
}: {
  value: string;
  today: LocalDate;
  max?: LocalDate;
  onPick: (date: LocalDate) => void;
  testID: string;
}) {
  const [month, setMonth] = useState<YearMonth>(monthOf(REAL_DATE.test(value) ? value : today));
  const [byYear, setByYear] = useState(false);
  const year = month.slice(0, 4);
  const step = (n: number) => {
    haptic('selection');
    setMonth((m) => addMonthsToMonth(m, byYear ? n * 12 : n));
  };
  const months = Array.from(
    { length: 12 },
    (_, i): YearMonth => `${year}-${String(i + 1).padStart(2, '0')}`,
  );
  const selectedMonth = REAL_DATE.test(value) ? monthOf(value) : null;

  return (
    <View style={styles.calendar}>
      <View style={styles.head}>
        <IconButton
          icon="chevron-left"
          accessibilityLabel={byYear ? 'Previous year' : 'Previous month'}
          onPress={() => step(-1)}
          testID={`${testID}-prev`}
        />
        <Press
          onPress={() => {
            haptic('selection');
            setByYear((v) => !v);
          }}
          accessibilityRole="button"
          accessibilityLabel={
            byYear ? `${year}, back to the days` : `${formatMonth(month)}, choose a month`
          }
          accessibilityState={{ expanded: byYear }}
          style={styles.title}
          testID={`${testID}-months`}
        >
          <Text variant="bodyStrong" numeric>
            {byYear ? year : formatMonth(month)}
          </Text>
          <Icon name={byYear ? 'chevron-up' : 'chevron-down'} size="xs" tone="muted" />
        </Press>
        <IconButton
          icon="chevron-right"
          accessibilityLabel={byYear ? 'Next year' : 'Next month'}
          onPress={() => step(1)}
          testID={`${testID}-next`}
        />
      </View>
      <View style={styles.page}>
        {byYear ? (
          Array.from({ length: months.length / MONTHS_IN_ROW }, (_, r) => (
            <View key={r} style={styles.monthRow}>
              {months.slice(r * MONTHS_IN_ROW, (r + 1) * MONTHS_IN_ROW).map((m) => {
                const chosen = m === selectedMonth;
                return (
                  <Press
                    key={m}
                    onPress={() => {
                      haptic('selection');
                      setMonth(m);
                      setByYear(false);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={formatMonth(m)}
                    accessibilityState={{ selected: chosen }}
                    style={styles.cell}
                    testID={`${testID}-month-${m}`}
                  >
                    <View style={styles.month(chosen, m === monthOf(today))}>
                      <Text variant="body" tone={chosen ? 'onAccent' : 'default'}>
                        {formatMonthShort(m)}
                      </Text>
                    </View>
                  </Press>
                );
              })}
            </View>
          ))
        ) : (
          <>
            <View style={styles.week}>
              {WEEKDAYS.map((w, i) => (
                <View key={i} style={styles.cell}>
                  <Text variant="caption" tone="muted">
                    {w}
                  </Text>
                </View>
              ))}
            </View>
            {monthWeeks(month).map((week, w) => (
              <View key={w} style={styles.week}>
                {week.map((date, d) => {
                  if (date === null) return <View key={d} style={styles.cell} />;
                  const chosen = date === value;
                  const late = max !== undefined && date > max;
                  return (
                    <Press
                      key={d}
                      onPress={() => onPick(date)}
                      disabled={late}
                      accessibilityRole="button"
                      accessibilityLabel={formatFullDate(date)}
                      accessibilityState={{ selected: chosen, disabled: late }}
                      style={styles.cell}
                      testID={`${testID}-day-${date}`}
                    >
                      <View style={styles.day(chosen, date === today, late)}>
                        <Text variant="body" numeric tone={chosen ? 'onAccent' : 'default'}>
                          {String(Number(date.slice(8, 10)))}
                        </Text>
                      </View>
                    </Press>
                  );
                })}
              </View>
            ))}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  value: { flex: 1 },
  calendar: {
    width: '100%',
    maxWidth: theme.size.calendarMaxWidth,
    alignSelf: 'center',
    gap: theme.space.xs,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: {
    minHeight: theme.size.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.xs,
    paddingHorizontal: theme.space.md,
  },
  // The weekdays and six weeks, whatever the month: the sheet keeps its height.
  page: { height: theme.size.touchTarget * 7 },
  week: { height: theme.size.touchTarget, flexDirection: 'row' },
  monthRow: { flex: 1, flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  day: (chosen: boolean, today: boolean, late: boolean) => ({
    width: theme.size.avatarMd + theme.space.xs,
    height: theme.size.avatarMd + theme.space.xs,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: chosen ? theme.colors.accent : 'transparent',
    borderWidth: today && !chosen ? theme.size.borderWidth : 0,
    borderColor: theme.colors.accent,
    opacity: late ? 0.35 : 1,
  }),
  month: (chosen: boolean, current: boolean) => ({
    height: theme.size.touchTarget,
    paddingHorizontal: theme.space.xl,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: chosen ? theme.colors.accent : 'transparent',
    borderWidth: current && !chosen ? theme.size.borderWidth : 0,
    borderColor: theme.colors.accent,
  }),
}));
