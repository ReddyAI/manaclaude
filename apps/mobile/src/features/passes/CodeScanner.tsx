import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import {
  CameraView,
  PermissionStatus,
  useCameraPermissions,
  type BarcodeScanningResult,
} from 'expo-camera';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { readyReader } from './codeReader';
import { SCAN_TYPES } from './scanCode';

/**
 * Whether this device can scan a code with its camera. Phones always can;
 * a browser can when it offers camera access (a secure page with a camera).
 */
export function canScanCodes(): boolean {
  if (Platform.OS !== 'web') return true;
  const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  return typeof media?.getUserMedia === 'function';
}

/**
 * The camera, in the pass sheet, reading one barcode or QR code. It asks for
 * the camera the first time; if that is refused it says so plainly and, on a
 * phone, offers the app's settings. The first code it reads is handed back
 * and the camera closes.
 */
export function CodeScanner({
  onScanned,
  onCancel,
}: {
  onScanned: (result: { type: string; data: string }) => void;
  onCancel: () => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [failed, setFailed] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const asked = useRef(false);
  const done = useRef(false);

  // Ask once, as the scanner opens, when the system still lets us ask.
  useEffect(() => {
    if (!permission || permission.granted || !permission.canAskAgain || asked.current) return;
    asked.current = true;
    void requestPermission();
  }, [permission, requestPermission]);

  useEffect(() => {
    let here = true;
    // Without it the camera says itself what went wrong.
    const go = () => here && setReady(true);
    readyReader().then(go, go);
    return () => {
      here = false;
    };
  }, []);

  const scanned = (result: BarcodeScanningResult) => {
    if (done.current || !result.data) return;
    done.current = true;
    onScanned({ type: result.type, data: result.data });
  };

  const cancel = (
    <Button label="Cancel" variant="ghost" onPress={onCancel} testID="pass-scan-cancel" />
  );

  if (!permission || !ready) {
    return (
      <VStack gap="sm" testID="pass-scanner">
        <Text variant="body" tone="muted">
          Opening the camera…
        </Text>
        {cancel}
      </VStack>
    );
  }

  if (!permission.granted) {
    const web = Platform.OS === 'web';
    // Still waiting for the answer to the system's own question.
    if (permission.status === PermissionStatus.UNDETERMINED) {
      return (
        <VStack gap="sm" testID="pass-scanner">
          <Text variant="body" tone="muted">
            Waiting for camera access…
          </Text>
          {cancel}
        </VStack>
      );
    }
    return (
      <VStack gap="sm" testID="pass-scanner">
        <Text variant="body" tone="danger" testID="pass-scan-denied">
          {web
            ? 'Passbook is not allowed to use the camera. Allow the camera for this site in your browser, then try again, or type the number instead.'
            : 'Passbook is not allowed to use the camera. Allow it in Settings, then try again, or type the number instead.'}
        </Text>
        <HStack gap="sm" wrap>
          {permission.canAskAgain ? (
            <Button
              label="Allow the camera"
              variant="secondary"
              onPress={() => void requestPermission()}
              testID="pass-scan-allow"
            />
          ) : !web ? (
            <Button
              label="Open settings"
              variant="secondary"
              icon="settings"
              onPress={() => void Linking.openSettings()}
              testID="pass-scan-settings"
            />
          ) : null}
          {cancel}
        </HStack>
      </VStack>
    );
  }

  return (
    <VStack gap="sm" testID="pass-scanner">
      {failed ? (
        <Text variant="body" tone="danger" testID="pass-scan-failed">
          {`The camera did not start. ${failed} You can type the number instead.`}
        </Text>
      ) : (
        <View style={styles.frame}>
          <CameraView
            style={styles.camera}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: [...SCAN_TYPES] }}
            onBarcodeScanned={scanned}
            onMountError={(e) => setFailed(e.message)}
            testID="pass-camera"
          />
        </View>
      )}
      {failed ? null : (
        <Text variant="caption" tone="muted">
          Hold the barcode or QR code steady inside the picture.
        </Text>
      )}
      {cancel}
    </VStack>
  );
}

const styles = StyleSheet.create((theme) => ({
  frame: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    backgroundColor: theme.colors.surfaceSunken,
  },
  camera: { flex: 1 },
}));
