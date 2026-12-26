import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Events, Problem, Target } from '../types';
import { FakePhone } from './fakePhone';

/**
 * The phone's recognizer, with a stand-in for the phone. Every test starts
 * with a new app on the same phone, so what was found out is forgotten and
 * what was saved is not.
 */
let mockPhone: FakePhone | null;
jest.mock('expo', () => ({ requireOptionalNativeModule: () => mockPhone }));
const language = jest.spyOn(Intl, 'DateTimeFormat');
const speaks = (locale: string) =>
  language.mockReturnValue({ resolvedOptions: () => ({ locale }) } as Intl.DateTimeFormat);

let recognizer: typeof import('../recognizer');
const newApp = () => jest.isolateModules(() => void (recognizer = require('../recognizer')));
let phone: FakePhone;

beforeEach(async () => {
  await AsyncStorage.clear();
  phone = mockPhone = new FakePhone();
  speaks('en-US');
  newApp();
});
// Whatever still listens stops.
afterEach(() => phone.send('end'));

const soon = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
interface Heard {
  words: string[];
  started: number;
  volume: number[];
  end: Problem | null | undefined;
}

async function listen(target: Target = { lang: 'en-US' }, names: string[] = []) {
  const heard: Heard = { words: [], started: 0, volume: [], end: undefined };
  const on: Events = {
    start: () => (heard.started += 1),
    words: (all) => heard.words.push(all),
    volume: (level) => heard.volume.push(level),
    end: (problem) => {
      expect(heard.end).toBeUndefined();
      heard.end = problem;
    },
  };
  const running = recognizer.start(target, names, on);
  await soon();
  return { heard, running };
}

describe('finding out whether it can listen', () => {
  it('has no microphone to show where the app was built without a recognizer', async () => {
    expect(recognizer.canSpeak()).toBe(true);
    mockPhone = null;
    expect(recognizer.canSpeak()).toBe(false);
    expect(await recognizer.prepare()).toEqual({ kind: 'unsupported' });
  });

  it("listens in the phone's language, and asks for that once", async () => {
    speaks('en-IN-u-mu-celsius');
    phone.installed = ['en-US', 'en-IN'];
    expect(await recognizer.prepare()).toEqual({ lang: 'en-IN' });
    expect(await recognizer.prepare()).toEqual({ lang: 'en-IN' });
    expect(phone.getSupportedLocales).toHaveBeenCalledTimes(1);
    expect(phone.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('asks for the microphone, and says so when that was refused', async () => {
    phone.permission = { granted: false, canAskAgain: true };
    phone.answer = { granted: false, canAskAgain: true };
    expect(await recognizer.prepare()).toEqual({ kind: 'refused', forGood: false });
    phone.answer = { granted: false, canAskAgain: false };
    expect(await recognizer.prepare()).toEqual({ kind: 'refused', forGood: true });
    phone.answer = { granted: true, canAskAgain: true };
    expect(await recognizer.prepare()).toEqual({ lang: 'en-US' });
  });

  it('looks again for a pack that was missing, and downloads it', async () => {
    speaks('en-IN');
    phone.installed = [];
    phone.offered = ['de-DE', 'en-IN', 'en-US'];
    expect(await recognizer.prepare()).toEqual({ kind: 'pack', lang: 'en-IN' });
    expect(await recognizer.getPack('en-IN')).toBe('ready');
    expect(phone.androidTriggerOfflineModelDownload).toHaveBeenCalledWith({ locale: 'en-IN' });
    phone.installed = ['en-IN'];
    expect(await recognizer.prepare()).toEqual({ lang: 'en-IN' });
    phone.androidTriggerOfflineModelDownload.mockResolvedValue({ status: 'download_scheduled' });
    expect(await recognizer.getPack('en-IN')).toBe('later');
  });

  it('believes the recognizer over its list once it was asked to get the pack', async () => {
    phone.installed = [];
    phone.offered = ['en-US'];
    expect(await recognizer.prepare()).toEqual({ kind: 'pack', lang: 'en-US' });
    phone.androidTriggerOfflineModelDownload.mockRejectedValueOnce(new Error('error_1'));
    await expect(recognizer.getPack('en-US')).rejects.toThrow('error_1');
    // The list still says no. Listening shows whether that is so.
    expect(await recognizer.prepare()).toEqual({ lang: 'en-US' });
    const { heard } = await listen();
    phone.fail('language-not-supported', 13);
    expect(heard.end).toEqual({ kind: 'pack', lang: 'en-US' });
    expect(await recognizer.prepare()).toEqual({ kind: 'pack', lang: 'en-US' });
  });

  it("tries the phone's language when the recognizer doesn't say what it has", async () => {
    speaks('en-IN');
    phone.getSupportedLocales.mockRejectedValue(new Error('error_5'));
    expect(await recognizer.prepare()).toEqual({ lang: 'en-IN' });
    phone.getSupportedLocales.mockResolvedValue({ locales: [], installedLocales: [] });
    expect(await recognizer.prepare()).toEqual({ lang: 'en-IN' });
  });

  it('is not for a phone that is too old to promise it stays offline', async () => {
    phone.recent = false;
    expect(await recognizer.prepare()).toEqual({ kind: 'unsupported', why: 'it needs Android 13' });
  });

  it('says what the recognizers have when none can be used', async () => {
    phone.installed = ['de-DE'];
    phone.offered = ['fr-FR'];
    expect(await recognizer.prepare()).toEqual({ kind: 'unsupported', why: 'own 1 of 2' });
    phone.offline = false;
    phone.services = ['com.oem.voice'];
    expect(await recognizer.prepare()).toEqual({ kind: 'unsupported', why: 'none in 1' });
    phone.services = ['com.google.android.tts', 'com.google.android.as'];
    phone.getSupportedLocales.mockImplementation(async ({ androidRecognitionServicePackage }) => {
      if (androidRecognitionServicePackage === 'com.google.android.as') throw new Error('14');
      return { locales: ['en-US', 'en-IN'], installedLocales: [] };
    });
    expect(await recognizer.prepare()).toEqual({
      kind: 'unsupported',
      why: 'as silent, tts 0 of 2',
    });
  });

  it("uses one of Google's recognizers only when it has the pack", async () => {
    phone.offline = false;
    phone.services = ['com.oem.voice', 'com.google.android.tts', 'com.google.android.as'];
    phone.getSupportedLocales.mockImplementation(async ({ androidRecognitionServicePackage }) => ({
      locales: ['en-US'],
      installedLocales:
        androidRecognitionServicePackage === 'com.google.android.tts' ? ['en-US'] : [],
    }));
    const target = { lang: 'en-US', service: 'com.google.android.tts' };
    expect(await recognizer.prepare()).toEqual(target);
    await listen(target, ['Zerodha']);
    expect(phone.options[0]).toMatchObject({
      androidRecognitionServicePackage: 'com.google.android.tts',
      androidIntentOptions: { EXTRA_PREFER_OFFLINE: true },
    });
    // Your names stay with the phone's own recognizer.
    expect(phone.options[0]!.contextualStrings).toBeUndefined();
    phone.send('end');
    // Nor can it be told to download a pack.
    const { heard } = await listen(target);
    phone.fail('language-not-supported', 13);
    expect(heard.end).toEqual({ kind: 'unsupported', why: 'com.google.android.tts 13' });

    newApp();
    phone.getSupportedLocales.mockResolvedValue({ locales: ['en-US'], installedLocales: [] });
    expect(await recognizer.prepare()).toMatchObject({ kind: 'unsupported' });
  });
});

describe('listening', () => {
  it('keeps to the phone, and writes down the parts one after the other', async () => {
    const { heard, running } = await listen({ lang: 'en-IN' }, ['Zerodha']);
    expect(phone.options[0]).toMatchObject({
      lang: 'en-IN',
      requiresOnDeviceRecognition: true,
      interimResults: true,
      continuous: true,
      contextualStrings: [...recognizer.MONEY_WORDS, 'Zerodha'],
    });
    phone.send('start');
    phone.send('volumechange', { value: 5 });
    phone.send('volumechange', { value: -2 });
    phone.hear('add forty');
    phone.hear('Add $45 at Shell', true);
    phone.hear('for gas');
    phone.hear('');
    phone.hear('for gas yesterday.', true);
    running.stop();
    expect(phone.calls).toEqual(['start', 'stop']);
    // Nothing new after the last part, which Android calls an error.
    phone.fail('no-speech', 7);
    expect(heard).toEqual({
      started: 1,
      volume: [0.5, 0],
      words: [
        'add forty',
        'Add $45 at Shell',
        'Add $45 at Shell for gas',
        'Add $45 at Shell',
        'Add $45 at Shell for gas yesterday.',
      ],
      end: null,
    });
    expect(phone.listening()).toBe(0);
  });

  it('keeps the words when the last result comes back empty', async () => {
    const { heard } = await listen();
    phone.hear('Add $12 for lunch');
    phone.hear('', true);
    phone.send('end');
    expect(heard.words.at(-1)).toBe('Add $12 for lunch');
    expect(heard.end).toBeNull();
  });

  it('tries the other way at once when the phone will not have the first, and keeps to it', async () => {
    const { heard } = await listen();
    phone.fail('client', 5);
    expect(phone.options[1]).toMatchObject({ requiresOnDeviceRecognition: true });
    expect(phone.options[1]!.continuous).toBeUndefined();
    phone.send('start');
    phone.hear('Add $12 for lunch', true);
    phone.send('end');
    expect(heard.words).toEqual(['Add $12 for lunch']);
    expect(heard.end).toBeNull();

    // The next time the app is opened, too.
    newApp();
    await recognizer.prepare();
    await listen();
    expect(phone.options[2]!.continuous).toBeUndefined();
  });

  it('gives the reason when neither way works', async () => {
    const { heard } = await listen();
    phone.fail('client', 5);
    // Passbook may use the microphone, or it would not have come this far. The recognizer may not.
    phone.fail('service-not-allowed', 9);
    expect(phone.calls).toEqual(['start', 'start']);
    expect(heard.end).toEqual({ kind: 'failed', code: 'service-not-allowed 9' });
  });

  it('gives the reason when it cannot even be started', async () => {
    phone.start = () => {
      phone.calls.push('start');
      throw new Error('No recognizer');
    };
    const { heard } = await listen();
    expect(phone.calls).toEqual(['start', 'start']);
    expect(heard.end).toEqual({ kind: 'failed', code: 'No recognizer' });
    expect(phone.listening()).toBe(0);
  });

  it('says what else stood in the way, without another try', async () => {
    const reasons: [string, Problem][] = [
      ['language-not-supported', { kind: 'pack', lang: 'en-US' }],
      ['no-speech', { kind: 'silence' }],
      ['speech-timeout', { kind: 'silence' }],
      ['not-allowed', { kind: 'refused', forGood: false }],
    ];
    for (const [error, end] of reasons) {
      phone.calls = [];
      const { heard } = await listen();
      phone.fail(error);
      expect(heard.end).toEqual(end);
      expect(phone.calls).toEqual(['start']);
    }
    const { heard } = await listen();
    phone.fail('busy', 8);
    phone.fail('busy', 8);
    expect(heard.end).toEqual({ kind: 'busy' });
  });

  it('takes the other way next time after a voice without words, or a second silence', async () => {
    const ways = () => phone.options.map((o) => o.continuous === true);
    await listen();
    phone.send('volumechange', { value: 1 });
    phone.fail('no-speech');
    await listen();
    phone.fail('no-speech');
    await listen();
    expect(ways()).toEqual([true, true, false]);
    phone.send('volumechange', { value: 8 });
    phone.fail('no-speech');
    await listen();
    expect(ways()).toEqual([true, true, false, true]);
    // Once a way has given words, silence is only silence.
    phone.hear('Add $12 for lunch', true);
    phone.send('end');
    for (let i = 0; i < 3; i++) {
      await listen();
      phone.send('volumechange', { value: 8 });
      phone.fail('no-speech');
    }
    expect(ways().slice(4)).toEqual([true, true, true]);
  });

  it('takes the other way next time when it does not even answer a stop', async () => {
    const { heard, running } = await listen();
    phone.send('start');
    phone.send('volumechange', { value: 8 });
    running.stop();
    running.abort();
    await soon(20);
    expect(heard.end).toBeUndefined();
    // Stopped in the middle of it, nothing is known.
    (await listen()).running.abort();
    await soon(20);
    await listen();
    expect(phone.options.map((o) => o.continuous === true)).toEqual([true, false, false]);
  });

  it('leaves the microphone before it takes it again', async () => {
    const first = await listen();
    phone.send('start');
    phone.hear('first');
    first.running.abort();
    // Tapped again before the phone has let go.
    const second = await listen();
    expect(phone.calls).toEqual(['start', 'abort']);
    await soon(20);
    expect(phone.calls).toEqual(['start', 'abort', 'start']);
    expect(first.heard.end).toBeUndefined();
    expect(second.heard.end).toBeUndefined();
    phone.hear('second');
    expect(first.heard.words).toEqual(['first']);
    expect(second.heard.words).toEqual(['second']);
  });

  it('does not start when it was stopped before the microphone was free', async () => {
    const first = await listen();
    first.running.abort();
    const second = recognizer.start({ lang: 'en-US' }, [], {
      start: jest.fn(),
      words: jest.fn(),
      volume: jest.fn(),
      end: jest.fn(),
    });
    second.abort();
    await soon(20);
    expect(phone.calls).toEqual(['start', 'abort']);
  });
});

describe('a recognizer that does not answer', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] }));
  afterEach(() => jest.useRealTimers());

  it('is not waited for when asked what it has', async () => {
    phone.getSupportedLocales.mockReturnValue(new Promise(() => {}));
    const got = recognizer.prepare();
    await jest.advanceTimersByTimeAsync(2_000);
    expect(await got).toEqual({ lang: 'en-US' });
  });

  it('is asked the other way, and then given up', async () => {
    const end = jest.fn();
    recognizer.start({ lang: 'en-US' }, [], {
      start: jest.fn(),
      words: jest.fn(),
      volume: jest.fn(),
      end,
    });
    await jest.advanceTimersByTimeAsync(4_010);
    expect(phone.calls).toEqual(['start', 'abort', 'start']);
    expect(end).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(4_010);
    expect(phone.calls).toEqual(['start', 'abort', 'start', 'abort']);
    expect(end).toHaveBeenCalledWith({ kind: 'failed', code: 'no answer' });
  });
});
