import { useEffect, useState } from 'react';
import { Button } from '../../design/components/Button';
import { BottomSheet } from '../../design/components/BottomSheet';
import { HStack, VStack } from '../../design/components/Layout';
import { Private } from '../../design/components/Private';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { SheetActions } from '../../design/components/SheetActions';
import { Steps } from '../../design/components/Steps';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { errorText, isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { CopyRow } from '../assistants/CopyRow';
import { NeedsBackend } from '../backend/NeedsBackend';
import { downloadExtension, findExtensionFile, type ExtensionFile } from './extensionFile';
import { linkText } from './extensionText';
import { extensionLink, makeCode, takeKeyBack } from './orderKey';

/** How often the page looks whether the extension has used a code that was just made. */
const LOOK_EVERY_MS = 4_000;

const PRIVACY =
  "It sends order numbers, dates, item names and amounts to your own backend. Addresses, card numbers and passwords aren't read.";

/**
 * Puts the Chrome extension (extensions/orders) in place: the download, the
 * steps to load it, and a code that lets it send orders. The code is shown once
 * and only here; it can add orders and nothing else.
 */
export function ExtensionScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { value: link, loading, error } = extensionLink.use();
  const [file, setFile] = useState<ExtensionFile | null>(null);
  const [code, setCode] = useState<{ text: string; scope: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<'code' | 'disconnect' | null>(null);
  /** What the sheet asks, kept while it slides away. */
  const [asked, setAsked] = useState<'code' | 'disconnect'>('code');

  useEffect(() => {
    if (ready) void extensionLink.load();
  }, [ready, config.scope]);
  useEffect(() => {
    let here = true;
    void findExtensionFile().then((found) => {
      if (here) setFile(found);
    });
    return () => {
      here = false;
    };
  }, []);

  // A code of another backend, or one that is in use by now, has no more to do here.
  const used = !!link?.key?.lastUsedAt;
  const shown = code && code.scope === config.scope && !used ? code.text : null;
  const waiting = shown !== null;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void extensionLink.load(), LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  if (!ready) {
    return (
      <Screen title="Chrome extension" back="/orders" width="narrow" testID="screen-extension">
        <NeedsBackend why="The extension sends your orders to your backend." />
      </Screen>
    );
  }

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      haptic('confirm');
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };
  const make = () => run(async () => setCode({ text: await makeCode(), scope: config.scope }));
  const disconnect = () =>
    run(async () => {
      await takeKeyBack();
      setCode(null);
    });
  const ask = (what: 'code' | 'disconnect') => {
    setAsked(what);
    setAsking(what);
  };

  const status = linkText(link);
  const onComputer = file === 'here' || file === 'missing';
  const older = link !== null && !link.supported;

  return (
    <Screen title="Chrome extension" back="/orders" width="narrow" testID="screen-extension">
      <Section padded>
        <VStack gap="sm">
          <Text variant="body">
            {
              'It reads your Amazon and Target orders in Chrome on your computer and sends them here. Each order is matched to its charge, so you see what you bought and can split the charge by item.'
            }
          </Text>
          <Text variant="caption" tone="muted">
            {PRIVACY}
          </Text>
          {status ? (
            <Text variant="bodyStrong" tone={used ? 'income' : 'default'} testID="extension-status">
              {status}
            </Text>
          ) : null}
        </VStack>
      </Section>

      {older ? (
        <Section padded>
          <Text variant="body" testID="extension-older">
            {"Your backend is older than this app and can't take orders from the extension yet."}
          </Text>
        </Section>
      ) : file === 'elsewhere' ? (
        <Section title="On your computer" padded>
          <Text variant="body" testID="extension-elsewhere">
            Open Passbook in Chrome there, then Transactions, Orders, Chrome extension. The download
            and the code are on that page.
          </Text>
        </Section>
      ) : onComputer ? (
        <>
          <Section title="Put it in Chrome" padded testID="extension-install">
            <Steps
              steps={[
                {
                  text: 'Download the extension and unzip it: right-click the file and choose Extract all on Windows, or double-click it on a Mac.',
                  below:
                    file === 'here' ? (
                      <HStack>
                        <Button
                          label="Download"
                          icon="download"
                          variant={used ? 'secondary' : 'primary'}
                          size="sm"
                          accessibilityLabel="Download the extension"
                          onPress={downloadExtension}
                          testID="extension-download"
                        />
                      </HStack>
                    ) : (
                      <Text variant="caption" tone="muted" testID="extension-missing">
                        {'This copy of the website was made without it. The next release has it.'}
                      </Text>
                    ),
                },
                'Move the folder passbook-orders to a place where it can stay, such as Documents. Chrome reads it from there.',
                {
                  text: "Paste this into Chrome's address bar:",
                  below: (
                    <CopyRow
                      label="Address"
                      value="chrome://extensions"
                      titled
                      testID="extension-address"
                    />
                  ),
                },
                'Switch on Developer mode at the top right.',
                'Press Load unpacked and choose the folder passbook-orders.',
              ]}
            />
          </Section>

          <Section title="Connect it" padded testID="extension-connect">
            <VStack gap="md">
              {shown ? (
                <Private>
                  <VStack gap="sm">
                    <CopyRow label="Code" value={shown} sensitive testID="extension-code" />
                    <Text variant="body">
                      {
                        "Click the puzzle piece at the top right of Chrome, open Passbook orders, paste the code and press Connect. Chrome asks whether it may use your backend's address: allow it."
                      }
                    </Text>
                    <Text variant="caption" tone="muted">
                      The code is shown only now. If you lose it, make a new one.
                    </Text>
                  </VStack>
                </Private>
              ) : (
                <Text variant="body" testID="extension-about-code">
                  {used
                    ? 'The extension can send orders. A new code takes the place of the one it has.'
                    : "The extension needs a code from here. With it, it can add orders and do nothing else: it can't read your accounts or change anything."}
                </Text>
              )}
              <HStack gap="sm" wrap>
                {shown ? null : (
                  <Button
                    label={link?.key ? 'Make a new code' : 'Make a code'}
                    icon="key-round"
                    variant={used ? 'secondary' : 'primary'}
                    size="sm"
                    loading={busy && asking === null}
                    disabled={busy || (link === null && loading)}
                    onPress={() => (used ? ask('code') : void make())}
                    yours
                    testID="extension-make-code"
                  />
                )}
                {link?.key ? (
                  <Button
                    label="Disconnect"
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onPress={() => ask('disconnect')}
                    testID="extension-disconnect"
                  />
                ) : null}
              </HStack>
            </VStack>
          </Section>

          <Section title="Get your orders" padded testID="extension-use">
            <Steps
              steps={[
                'Open Passbook orders in Chrome, choose how far back, and press Get orders at Amazon or Target.',
                'If the shop wants you to sign in, do that in the tab that opens. Reading goes on after it.',
                'Your orders show up under Orders, matched to their charges. From then on it only looks for new ones.',
              ]}
            />
          </Section>
        </>
      ) : null}

      {/* A phone can't set it up, but it can cut it off. */}
      {file === 'elsewhere' && link?.key ? (
        <HStack>
          <Button
            label="Disconnect"
            variant="secondary"
            size="sm"
            disabled={busy}
            onPress={() => ask('disconnect')}
            testID="extension-disconnect"
          />
        </HStack>
      ) : null}
      {(problem ?? error) ? (
        <Text variant="caption" tone="danger" testID="extension-problem">
          {problem ?? error}
        </Text>
      ) : null}

      <BottomSheet
        visible={asking !== null}
        onClose={() => setAsking(null)}
        title={asked === 'code' ? 'Make a new code?' : 'Disconnect the extension?'}
        testID="extension-ask"
        footer={
          <SheetActions
            aside={
              <Button
                label="Keep it"
                variant="secondary"
                disabled={busy}
                onPress={() => setAsking(null)}
                testID="extension-keep"
              />
            }
          >
            <Button
              label={asked === 'code' ? 'Make a new code' : 'Disconnect'}
              variant="danger"
              loading={busy}
              onPress={() => void (asked === 'code' ? make() : disconnect())}
              fullWidth
              testID="extension-yes"
            />
          </SheetActions>
        }
      >
        <Text variant="body">
          {asked === 'code'
            ? 'The code the extension has now stops working, so it has to be connected again with the new one.'
            : "It can't send orders any more. The orders it has sent stay."}
        </Text>
      </BottomSheet>
    </Screen>
  );
}
