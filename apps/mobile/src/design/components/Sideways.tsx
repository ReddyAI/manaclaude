import { createContext, useContext, type ReactElement } from 'react';
import { GestureDetector, useNativeGesture } from 'react-native-gesture-handler';

/** True where a swipe turns to the next tab: on the tabs in the phone's app. */
export const TabsTurn = createContext(false);

/**
 * Around a list that scrolls sideways, right around its `ScrollView`: the finger
 * is the list's, and doesn't turn to the next tab. Without this the two only race.
 * The list starts after 8 dp and the tab after 18, but a quick finger passes both
 * between one report of where it is and the next.
 */
export function Sideways({ children }: { children: ReactElement }) {
  return useContext(TabsTurn) ? <Keeps>{children}</Keeps> : children;
}

function Keeps({ children }: { children: ReactElement }) {
  const scrolling = useNativeGesture({
    disallowInterruption: true,
    shouldCancelWhenOutside: false,
  });
  return <GestureDetector gesture={scrolling}>{children}</GestureDetector>;
}
