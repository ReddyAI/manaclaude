import * as Linking from 'expo-linking';
import { useRef, useState } from 'react';
import { formatFullDate, todayLocal, type AiPlan } from '@manaclaude/shared';
import { BottomSheet } from '../../../design/components/BottomSheet';
import { Button } from '../../../design/components/Button';
import { TextField } from '../../../design/components/Controls';
import { Form } from '../../../design/components/Form';
import { HStack } from '../../../design/components/Layout';
import { Private } from '../../../design/components/Private';
import { SheetActions, SheetConfirm, SheetRows } from '../../../design/components/SheetActions';
import { Steps } from '../../../design/components/Steps';
import { Text } from '../../../design/components/Text';
import { haptic } from '../../../design/haptics';
import { errorText, isSuperseded } from '../../../data/backend/client';
import { aiStatusStore } from '../../ask/aiStatus';
import { DetailRow } from '../../transactions/DetailRow';
import { linkPlan, unlinkPlan } from './aiApi';
import { signInToPlan } from './planSignIn';

const DATA_CONTROLS = 'https://chatgpt.com/#settings/DataControls';
const USAGE = 'https://chatgpt.com/settings/usage';

const open = (url: string) => void Linking.openURL(url).catch(() => {});

/**
 * Links a ChatGPT plan, so that it answers in place of a key. You sign in on
 * ChatGPT's own page; the backend keeps the sign-in, encrypted, and this
 * device never holds it.
 */
export function PlanSheet({
  plan,
  visible,
  onClose,
}: {
  plan: AiPlan | null;
  visible: boolean;
  onClose: () => void;
}) {
  const [address, setAddress] = useState('');
  /** The browser's last address has to come from you. */
  const [pasting, setPasting] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null);
  /** Goes up when the sheet closes: what was still under way then says nothing in the next one. */
  const opening = useRef(0);
  const linked = plan !== null && !plan.ended;

  const reset = () => {
    setAddress('');
    setPasting(false);
    setUnlinking(false);
    setNote(null);
  };
  const close = () => {
    opening.current += 1;
    reset();
    onClose();
  };
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    const mine = opening.current;
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (e) {
      // It may have gone through all the same, when only the answer got lost.
      void aiStatusStore.load();
      if (isSuperseded(e)) return close();
      if (mine !== opening.current) return;
      haptic('reject');
      setUnlinking(false);
      setNote({ text: errorText(e), failed: true });
    } finally {
      setBusy(false);
    }
  };
  const done = () => {
    haptic('confirm');
    reset();
  };

  const signIn = () =>
    run(async () => {
      const mine = opening.current;
      const result = await signInToPlan();
      if (result === 'linked') return done();
      if (mine === opening.current) setPasting(true);
    });
  const link = () => {
    if (!address.trim()) return setNote({ text: 'Paste the address first.', failed: true });
    void run(async () => {
      await linkPlan(address.trim());
      done();
    });
  };
  const unlink = () =>
    run(async () => {
      const told = await unlinkPlan();
      done();
      if (!told)
        setNote({
          text: "Unlinked here, but ChatGPT couldn't be told. Disconnect Passbook there too: Settings, Security and login, Login connections.",
          failed: false,
        });
    });

  const said = note ? (
    <Text
      variant="caption"
      tone={note.failed ? 'danger' : 'muted'}
      testID={note.failed ? 'ai-plan-error' : 'ai-plan-note'}
    >
      {note.text}
    </Text>
  ) : null;

  const footer = unlinking ? (
    <SheetConfirm
      question="Unlink your plan? The AI has nothing to answer with then, until you link it again, add a key or pick another one."
      label="Unlink"
      loading={busy}
      onConfirm={() => void unlink()}
      onKeep={() => setUnlinking(false)}
      testID="ai-plan-unlink-confirm"
    />
  ) : linked ? (
    <SheetActions
      note={said}
      aside={
        <Button
          label="Unlink"
          variant="secondary"
          disabled={busy}
          onPress={() => setUnlinking(true)}
          testID="ai-plan-unlink"
        />
      }
    >
      <Button
        label="See usage in ChatGPT"
        variant="secondary"
        fullWidth
        onPress={() => open(USAGE)}
        yours
        testID="ai-plan-usage"
      />
    </SheetActions>
  ) : pasting ? (
    <SheetActions
      note={said}
      aside={
        <Button
          label="Start over"
          variant="secondary"
          disabled={busy}
          onPress={() => void signIn()}
          yours
          testID="ai-plan-again"
        />
      }
    >
      <Button label="Link" fullWidth loading={busy} onPress={link} yours testID="ai-plan-link" />
    </SheetActions>
  ) : (
    <SheetActions note={said}>
      <Button
        label="Sign in with ChatGPT"
        fullWidth
        loading={busy}
        onPress={() => void signIn()}
        yours
        testID="ai-plan-sign-in"
      />
    </SheetActions>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title="Your ChatGPT plan"
      testID="ai-plan-sheet"
      footer={footer}
    >
      <Private>
        {linked ? (
          <Form>
            <SheetRows>
              <DetailRow
                label="Account"
                value={plan.account ?? 'Linked'}
                testID="ai-plan-account"
              />
              {plan.linkedAt ? (
                <DetailRow
                  label="Linked on"
                  value={formatFullDate(todayLocal(new Date(plan.linkedAt)))}
                />
              ) : null}
            </SheetRows>
            <Text variant="body" tone="muted">
              What you ask here and what runs at night count toward your plan&apos;s limits. In
              ChatGPT&apos;s settings, Usage shows how much that is, and you can set a limit for
              Passbook there.
            </Text>
          </Form>
        ) : pasting ? (
          <Form>
            <Steps
              steps={[
                'Sign in on the page that opened in your browser, and allow Passbook to use your plan.',
                "The last page can't load, and that's fine: only its address is needed. Copy all of it and paste it here.",
              ]}
            />
            <TextField
              label="Address of the last page"
              value={address}
              onChangeText={setAddress}
              placeholder="http://127.0.0.1:1455/auth/callback?code="
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              keyboardType="url"
              onSubmitEditing={link}
              testID="ai-plan-address"
            />
          </Form>
        ) : (
          <Form>
            <Text
              variant="body"
              tone={plan ? 'danger' : 'muted'}
              testID={plan ? 'ai-plan-ended' : undefined}
            >
              {plan
                ? 'The link has ended. That happens after a month without use, or when it is taken back in ChatGPT. Sign in again to go on.'
                : 'Use the plan you pay for in place of a key. What Passbook asks counts toward its limits. Nothing is billed on top, unless you turned on extra credits in ChatGPT.'}
            </Text>
            <Steps
              steps={[
                {
                  text: `In ChatGPT's settings, Data controls, turn off "Improve the model for everyone". While it's on, OpenAI may train on what is sent with your plan, and that includes your finances.`,
                  below: (
                    <HStack>
                      <Button
                        label="Open Data controls"
                        size="sm"
                        variant="secondary"
                        onPress={() => open(DATA_CONTROLS)}
                        yours
                        testID="ai-plan-data-controls"
                      />
                    </HStack>
                  ),
                },
                'Sign in with ChatGPT and allow Passbook to use your plan. It takes Plus or Pro.',
              ]}
            />
          </Form>
        )}
      </Private>
    </BottomSheet>
  );
}
