import { useEffect, useState } from 'react';
import { SwitchRow } from '../../design/components/Form';
import { VStack } from '../../design/components/Layout';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { smoothness, type FrameCount, type ScreenRate } from '../../design/scrolling';

/** How often the numbers are read again, in ms. */
const EVERY = 1_000;

export const rateText = ({ now, top }: ScreenRate): string =>
  `This screen can draw ${Math.round(top)} times a second. Right now it draws ${Math.round(now)}.`;

export function countText({ frames, seconds, late, slowestMs }: FrameCount): string {
  if (frames === 0) return 'Nothing has scrolled yet.';
  const whole = Math.max(1, Math.round(seconds));
  return [
    `${frames} frames in ${whole} ${whole === 1 ? 'second' : 'seconds'} of scrolling, ${Math.round(frames / seconds)} a second.`,
    late === 0 ? 'None came late.' : `${late} came late (${((100 * late) / frames).toFixed(1)}%).`,
    `The slowest took ${Math.round(slowestMs)} ms.`,
  ].join(' ');
}

/**
 * How fast this phone draws the app, and how many frames came late while
 * something scrolled, as Android itself measures it. In the Android app only.
 */
export function ScrollingSection() {
  const phone = smoothness();
  return phone ? <Frames phone={phone} /> : null;
}

function Frames({ phone }: { phone: NonNullable<ReturnType<typeof smoothness>> }) {
  const [rate, setRate] = useState(() => phone.screenRate());
  const [count, setCount] = useState(() => phone.counted());
  const [tooOld, setTooOld] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => {
      setRate(phone.screenRate());
      setCount(phone.counted());
    }, EVERY);
    return () => clearInterval(timer);
  }, [phone]);

  const turn = async (on: boolean) => {
    if (on) setTooOld(!(await phone.startCounting()));
    else await phone.stopCounting();
    setCount(phone.counted());
  };
  return (
    <Section title="Scrolling" padded>
      <VStack gap="md">
        {rate ? (
          <Text variant="body" testID="status-screen-rate">
            {rateText(rate)}
          </Text>
        ) : null}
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
