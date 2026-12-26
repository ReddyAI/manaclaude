import type { ExpoSpeechRecognitionOptions } from 'expo-speech-recognition';

type Listener = (event: never) => void;
type Permission = { granted: boolean; canAskAgain: boolean };

/** Stands in for the phone's recognizer. Its events come when the test sends them, as on a phone. */
export class FakePhone {
  /** Every `start`, `stop` and `abort`, in order. */
  calls: string[] = [];
  options: ExpoSpeechRecognitionOptions[] = [];
  permission: Permission = { granted: true, canAskAgain: true };
  answer: Permission = { granted: true, canAskAgain: true };
  /** Android 13 or newer. */
  recent = true;
  /** Names a recognizer of its own for use without the internet. */
  offline = true;
  installed: string[] = ['en-US'];
  offered: string[] = [];
  services: string[] = [];
  private listeners = new Map<string, Set<Listener>>();

  addListener = (name: string, listener: Listener) => {
    const all = this.listeners.get(name) ?? new Set();
    this.listeners.set(name, all.add(listener));
    return { remove: () => void all.delete(listener) };
  };
  send = (name: string, event: object = {}) => {
    for (const listener of [...(this.listeners.get(name) ?? [])]) listener(event as never);
  };
  listening = () => [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0);

  /** What was recognized: some that can still change, or a part that is final. */
  hear = (transcript: string, isFinal = false) =>
    this.send('result', { isFinal, results: [{ transcript, confidence: 1, segments: [] }] });
  fail = (error: string, code?: number) => {
    this.send('error', { error, message: '', code });
    this.send('end');
  };

  supportsRecording = () => this.recent;
  supportsOnDeviceRecognition = () => this.offline;
  getSpeechRecognitionServices = () => this.services;
  getPermissionsAsync = jest.fn(async () => this.permission);
  requestPermissionsAsync = jest.fn(async () => this.answer);
  getSupportedLocales = jest.fn(
    async (_: {
      androidRecognitionServicePackage?: string;
    }): Promise<{ locales: string[]; installedLocales: string[] }> => ({
      locales: [...this.installed, ...this.offered],
      installedLocales: this.installed,
    }),
  );
  androidTriggerOfflineModelDownload = jest.fn(async () => ({ status: 'download_success' }));
  start = (options: ExpoSpeechRecognitionOptions) => {
    this.calls.push('start');
    this.options.push(options);
  };
  stop = () => void this.calls.push('stop');
  /** The real one says it was aborted and ends, a moment later. */
  abort = () => {
    this.calls.push('abort');
    setTimeout(() => this.fail('aborted'), 5);
  };
}
