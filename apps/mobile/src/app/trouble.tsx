import { useState } from 'react';
import { Button } from '../design/components/Button';
import { Screen } from '../design/components/Screen';
import { Text } from '../design/components/Text';

/** Only on this scratch branch: errors of every kind, to see what the phone does. */
export default function Trouble() {
  const [count, setCount] = useState(0);
  return (
    <Screen title="Trouble" back="/" testID="screen-trouble">
      <Text testID="trouble-count">{`Pressed ${count}`}</Text>
      <Button
        label="Press"
        testID="trouble-press"
        onPress={() => {
          setCount((c) => c + 1);
          throw new RangeError('in a press');
        }}
      />
      <Button
        label="Timer"
        testID="trouble-timer"
        onPress={() => {
          setCount((c) => c + 1);
          setTimeout(() => {
            throw new SyntaxError('in a timer');
          }, 100);
        }}
      />
      <Button
        label="Promise"
        testID="trouble-promise"
        onPress={() => {
          setCount((c) => c + 1);
          void Promise.reject(new EvalError('nobody waited'));
        }}
      />
    </Screen>
  );
}
