import type { ReactNode } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { LayerOverlay, setApp } from '../../../design/reach';
import { startAssistant } from '../assistant';
import { AssistantLayer } from '../AssistantLayer';
import { AssistantHost } from '../AssistantSheet';
import { getAssistant, type AssistantPhase } from '../state';

/**
 * The assistant works on its own between the test's actions, so React draws
 * as it does in the app instead of waiting for `act`.
 */
export function letItRun(): void {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
}

const overlay = (layer: number, drawer?: boolean) => (
  <AssistantLayer layer={layer} drawer={drawer} />
);

/** The app's root around a page: the assistant's bar in front, the page where it can read it. */
export function Root({ children }: { children: ReactNode }) {
  return (
    <GestureHandlerRootView>
      <LayerOverlay value={overlay}>
        <View ref={setApp}>{children}</View>
        <AssistantHost />
      </LayerOverlay>
    </GestureHandlerRootView>
  );
}

/** Waits until it is at this point, and gives its line. */
export async function until(phase: AssistantPhase): Promise<string> {
  await waitFor(
    () => {
      const now = getAssistant();
      if (now?.phase !== phase) throw new Error(`Still ${now?.phase}: ${now?.line}`);
    },
    { timeout: 4000, interval: 5 },
  );
  return getAssistant()!.line;
}

/** Starts a request and waits until it is at this point. */
export async function tell(goal: string, phase: AssistantPhase): Promise<string> {
  void startAssistant(goal);
  return until(phase);
}

export async function reply(text: string, phase: AssistantPhase): Promise<string> {
  await fireEvent.changeText(screen.getByTestId('assistant-answer'), text);
  await fireEvent.press(screen.getByTestId('assistant-send'));
  return until(phase);
}
