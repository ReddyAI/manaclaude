import AsyncStorage from '@react-native-async-storage/async-storage';
import { PROBLEM_SHAPES, safeMessage, type ProblemReport } from '@manaclaude/shared';
import { api, BackendError, supersededError } from '../../../data/backend/client';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { setBackendStatus } from '../../../data/backend/status';
import { fakeBackend, json, settle } from '../../../data/backend/__tests__/helpers';
import { notePress, noteStep, stepsSoFar } from '../../../data/steps';
import { noteExits, type ExitReasons } from '../exits';
import {
  getProblems,
  loadProblems,
  problemsSaved,
  reportProblem,
  resetProblems,
  sendProblems,
} from '../problems';

/** What is in a report, and how it gets to your backend. Everything is invented. */

const POST = 'POST /v1/problems';
let backend: ReturnType<typeof fakeBackend> | undefined;
const worker = (answer: () => Response | Promise<Response>) =>
  (backend = fakeBackend({ [POST]: answer }));
const waiting = () => getProblems().waiting;
const kept = async () =>
  JSON.parse((await AsyncStorage.getItem('passbook.problems')) ?? '[]') as ProblemReport[];

/** An error as the engine makes it. */
function broken(): unknown {
  try {
    return (undefined as unknown as { amount: number }).amount;
  } catch (e) {
    return e;
  }
}

beforeEach(async () => {
  resetProblems();
  await AsyncStorage.clear();
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  setBackendStatus({ mode: 'live' });
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  jest.useRealTimers();
});

describe('a report', () => {
  it('says what broke and where, with the steps before it', async () => {
    setBackendStatus({ mode: 'sample' });
    noteStep('opened', '(tabs)/transactions');
    notePress('txn-txn_8f3a');
    reportProblem('page', broken(), '\n    at TransactionRow (index.js:1:2)\n    at Screen');
    const [report] = waiting();
    expect(report).toMatchObject({
      kind: 'page',
      name: 'TypeError',
      page: '(tabs)/transactions',
      parts: ['TransactionRow (index.js:1:2)', 'Screen'],
      times: 1,
    });
    expect(report!.message).toMatch(/amount/);
    expect(report!.places[0]).toMatch(/problems\.test\.ts/);
    expect(report!.steps.slice(-2)).toEqual([
      { ago: 0, did: 'opened', what: '(tabs)/transactions' },
      { ago: 0, did: 'pressed', what: 'txn-txn*' },
    ]);
  });

  it('has nothing private in it, wherever that was', async () => {
    const { http } = jest.requireActual<typeof import('../../../data/backend/client')>(
      '../../../data/backend/client',
    );
    const real = http.fetch;
    http.fetch = async () => json(500, { error: 'internal', message: 'Rosa Diaz owes 40.12' });
    backend = { restore: () => void (http.fetch = real) } as typeof backend;
    const secrets = [
      '40731962',
      'pbd_4f9c',
      'ABCDEFGHJKLMNPQRSTUVWXYZABCD',
      'Rosa',
      '40.12',
      '2580',
    ];
    // What is typed into the fields for a code, a PIN and a recovery code never is a step;
    // the keys of the lock and of an amount aren't either.
    for (const digit of '2580') notePress(`pin-${digit}`);
    for (const key of '40.12') notePress(`pad-${key}`);
    for (const id of ['two-step-go', 'pass-save', 'recovery-kept', 'bill-forget-Rosa'])
      notePress(id);
    await api('POST', '/v1/two-step/on', { code: '40731962' }).catch(() => {});
    await api('PUT', '/v1/passes/pass_40731962?name=Rosa', { sealedPin: 'x' }).catch(() => {});
    const e = new Error(`${secrets.join(' ')}\n    at Rosa (40731962:1:2)`);
    e.name = 'Rosa 40.12!';
    reportProblem('code', e);
    reportProblem('promise', 'Rosa Diaz');
    reportProblem('promise', new BackendError(500, 'internal', 'Rosa Diaz owes 40.12'));
    expect(waiting()).toHaveLength(3);
    for (const secret of secrets) expect(JSON.stringify(waiting())).not.toContain(secret);
    expect(waiting().at(-1)!.message).toBe('HTTP 500 internal');
    // What the Worker checks as well.
    for (const r of waiting()) {
      expect(r.name).toMatch(PROBLEM_SHAPES.name);
      expect(r.page).toMatch(PROBLEM_SHAPES.page);
      expect(r.os).toMatch(PROBLEM_SHAPES.version);
      expect(r.app.version).toMatch(PROBLEM_SHAPES.version);
      expect(r.message === null || safeMessage(r.message) === r.message).toBe(true);
      for (const p of [...r.places, ...r.parts]) expect(p).toMatch(PROBLEM_SHAPES.place);
      for (const s of r.steps) expect(s.what).toMatch(PROBLEM_SHAPES.what);
    }
  });

  it("isn't made for no connection, or an answer nobody waits for", () => {
    expect(reportProblem('promise', new BackendError(0, 'offline', ''))).toBeNull();
    expect(reportProblem('promise', supersededError())).toBeNull();
    expect(reportProblem('promise', { name: 'AbortError' })).toBeNull();
    expect(waiting()).toEqual([]);
  });

  it('is one however often the same thing breaks', () => {
    setBackendStatus({ mode: 'sample' });
    const e = broken();
    expect(reportProblem('page', e)).toBe(reportProblem('page', e));
    reportProblem('page', e);
    expect(waiting().map((r) => r.times)).toEqual([3]);
  });
});

describe('on its way', () => {
  it('waits on the phone until there is a connection, also when the app was closed', async () => {
    setBackendStatus({ mode: 'sample' });
    reportProblem('page', broken());
    await problemsSaved();
    const [report] = await kept();
    // Another start of the app.
    resetProblems();
    await loadProblems();
    expect(waiting()).toEqual([report]);
    const b = worker(() => json(201, { number: 12 }));
    setBackendStatus({ mode: 'live' });
    await settle();
    expect(b.sent(POST).map((c) => c.body)).toEqual([report]);
    expect(waiting()).toEqual([]);
    expect(getProblems().numbers).toEqual({ [report!.id]: 12 });
    await problemsSaved();
    expect(await kept()).toEqual([]);
  });

  it('is sent again after a while when it was not taken, and not over and over', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    const b = worker(() => json(503, { error: 'maintenance', message: '' }));
    reportProblem('page', broken());
    await settle();
    await sendProblems();
    expect(b.sent(POST)).toHaveLength(1);
    jest.advanceTimersByTime(61_000);
    await sendProblems();
    expect(b.sent(POST)).toHaveLength(2);
    expect(waiting()).toHaveLength(1);
  });

  it('stays here with an older backend, and one that is refused goes', async () => {
    worker(() => json(404, { error: 'not_found', message: 'Not found.' }));
    reportProblem('page', broken());
    await settle();
    expect(getProblems().older).toBe(true);
    expect(waiting()).toHaveLength(1);
    backend!.restore();
    resetProblems();
    worker(() => json(400, { error: 'invalid_report', message: 'That is not a report.' }));
    reportProblem('page', broken());
    await settle();
    expect(waiting()).toEqual([]);
  });

  it('keeps ten at most, the newest', () => {
    setBackendStatus({ mode: 'sample' });
    for (let i = 0; i < 12; i += 1) {
      const e = new Error();
      e.name = `Trouble${String.fromCharCode(65 + i)}`;
      reportProblem('code', e);
    }
    expect(waiting()).toHaveLength(10);
    expect(waiting()[0]!.name).toBe('TroubleC');
  });

  it("isn't a step itself, nor a change that was kept", async () => {
    worker(() => json(201, { number: 1 }));
    const before = stepsSoFar().length;
    reportProblem('page', broken());
    await settle();
    expect(stepsSoFar()).toHaveLength(before);
  });
});

describe('why the app ended last time', () => {
  const phone = (exits: Awaited<ReturnType<ExitReasons['since']>>): ExitReasons => ({
    since: jest.fn(async (after: number) => exits.filter((e) => e.at > after)),
  });

  it('is reported once, with the steps up to then', async () => {
    setBackendStatus({ mode: 'sample' });
    noteStep('opened', 'rules');
    const at = Date.now();
    const crash = {
      at,
      kind: 'crash' as const,
      name: 'java.lang.IllegalStateException',
      place: 'at com.facebook.react.Bridge.run(Bridge.java:42)\nat Rosa Diaz owes 40',
    };
    // The first time ever there is nothing to compare with.
    await noteExits(phone([crash]));
    expect(waiting()).toEqual([]);
    await AsyncStorage.setItem('passbook.exits', String(at - 1000));
    await noteExits(phone([{ at: at + 5, kind: 'not_answering', name: null, place: '' }, crash]));
    expect(waiting()).toMatchObject([
      {
        id: `exit_${at}`,
        kind: 'crash',
        name: 'IllegalStateException',
        message: null,
        places: ['com.facebook.react.Bridge.run (Bridge.java:42)'],
        page: 'rules',
      },
      { kind: 'not_answering', name: 'NotAnswering', places: [] },
    ]);
    await noteExits(phone([crash]));
    expect(waiting()).toHaveLength(2);
  });

  it('is nothing where Android is missing', async () => {
    await noteExits(null);
    expect(waiting()).toEqual([]);
  });
});
