import { useEffect, useState } from 'react';
import { SwitchRow } from '../../design/components/Form';
import { VStack } from '../../design/components/Layout';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import type { Refreshes } from '../../design/frames';
import { counted, smoothness, startCounting, type ScreenRate } from '../../design/scrolling';

/** How often the numbers are read again, in ms. */
const EVERY = 1_000;

export const rateText = ({ now, top }: ScreenRate): string =>
  `This screen can draw ${Math.round(top)} times a second. Right now it draws ${Math.round(now)}.`;

export const aheadText = (ahead: boolean): string =>
  ahead
    ? 'Android has prepared this version to run fast.'
    : "Android hasn't prepared this version to run fast yet. It does that by itself while the phone charges and isn't used, often overnight.";

const percent = (part: number, of: number) => `${((100 * part) / of).toFixed(1)}%`;

export function countText({ all, skipped, longestMs, longestOn, pages }: Refreshes): string {
  if (all === 0) return 'Nothing has scrolled yet.';
  const moved = `The screen refreshed ${all.toLocaleString('en-US')} ${all === 1 ? 'time' : 'times'} while something moved`;
  if (skipped === 0) return `${moved}, each time with a new picture.`;
  const [worst] = [...pages].sort((a, b) => b.skipped - a.skipped);
  return [
    `${moved}. ${skipped.toLocaleString('en-US')} of them brought no new picture (${percent(skipped, all)}).`,
    worst && pages.length > 1
      ? `Most were on ${worst.page}: ${percent(worst.skipped, worst.all)} there.`
      : null,
    `The longest gap was ${Math.round(longestMs)} ms${longestOn ? `, on ${longestOn}` : ''}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * How fast this phone draws the app, and how often the screen had no new
 * picture while something moved, as Android itself measures it. In the
 * Android app only.
 */
export function ScrollingSection() {
  const phone = smoothness();
  return phone ? <Frames phone={phone} /> : null;
}

function Frames({ phone }: { phone: NonNullable<ReturnType<typeof smoothness>> }) {
  const [rate, setRate] = useState(() => phone.screenRate());
  const [count, setCount] = useState(counted);
  const [tooOld, setTooOld] = useState(false);
  const [ahead, setAhead] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    phone.compiledAhead().then(
      (is) => live && setAhead(is),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [phone]);
  useEffect(() => {
    const timer = setInterval(() => {
      setRate(phone.screenRate());
      setCount(counted());
    }, EVERY);
    return () => clearInterval(timer);
  }, [phone]);

  const turn = async (on: boolean) => {
    if (on) setTooOld(!(await startCounting()));
    else await phone.stopCounting();
    setCount(counted());
  };
  return (
    <Section title="Scrolling" padded>
      <VStack gap="md">
        {rate ? (
          <Text variant="body" testID="status-screen-rate">
            {rateText(rate)}
          </Text>
        ) : null}
        {ahead === null ? null : (
          <Text variant="body" testID="status-compiled">
            {aheadText(ahead)}
          </Text>
        )}
        <SwitchRow
          title="Count the frames"
          note={
            tooOld
              ? 'This needs Android 12 or newer.'
              : 'Switch it on, scroll through a few pages and come back. It stays on this phone.'
          }
          value={count !== null}
          onValueChange={(on) => void turn(on)}
          testID="switch-count-frames"
        />
        {count ? (
          <Text variant="body" testID="status-frames">
            {countText(count)}
          </Text>
        ) : null}
      </VStack>
    </Section>
  );
}
