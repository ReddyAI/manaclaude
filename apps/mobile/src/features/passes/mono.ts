import { Platform } from 'react-native';

/** For codes somebody reads out or types: every character is equally wide. */
export const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });
