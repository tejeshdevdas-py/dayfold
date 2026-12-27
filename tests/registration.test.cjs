'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const DayModel = require('../model.js');
const DayStore = require('../store.js');
const sync = require('../sync.js');

const source = readFileSync(join(__dirname, '..', 'cloud.js'), 'utf8');
const scope = 'https://planner.example/dayfold/';
const ref = 'exampleprojectref';
const authKey = 'dayfold.auth.' + ref;
const account = authKey + '.planner.tester';
const otherAccount = authKey + '.planner.other';
const endpoint = 'https://push.example/device';
const otherEndpoint = 'https://push.example/another';
// Synthetic bytes exercise both URL-safe base64 substitutions in applicationKey.
const bytes = Buffer.from([4, ...Array(32).fill([251, 255]).flat()]);
const project = {
  url: 'https://' + ref + '.supabase.co',
  publishableKey: 'sb_publishable_example_project_key',
  vapidKey: bytes.toString('base64url'),
};
const planner = DayModel.validate({ version: 1, tasks: [], projects: [] });
// All mocked I/O settles in microtasks. Include the background registration
// check, which intentionally does not hold up the planner's first render.
const settle = () => new Promise(setImmediate);

async function fixture({ optedIn = false, premium = true, rotated = false, status = 200, browser } = {}) {
  const entries = new Map([
    [authKey, 'returning-session'],
    [account, JSON.stringify(planner)],
    [account + '.linked', 'yes'],
    [otherAccount + '.push', 'yes'],
    [otherAccount + '.endpoint', otherEndpoint],
  ]);
  if (optedIn) {
    entries.set(account + '.push', 'yes');
    entries.set(account + '.endpoint', endpoint);
  }
  const f = {
    entries,
    status,
    now: Date.now(),
    prompts: 0,
    created: [],
    removed: [],
    calls: [],
    notices: [],
    args: (rpc) => f.calls.filter(([name]) => name === rpc).map(([, args]) => args),
  };
  function subscription(address, key) {
    return {
      endpoint: address,
      options: { applicationServerKey: Uint8Array.from(key).buffer },
      toJSON: () => ({ endpoint: address, keys: { auth: 'test-auth', p256dh: 'test-public' } }),
      async unsubscribe() {
        f.removed.push(address);
        if (f.sub === this) f.sub = null;
        return true;
      },
    };
  }
  const address = browser === undefined && optedIn ? endpoint : browser;
  f.sub = address ? subscription(address, rotated ? Buffer.alloc(65, 4) : bytes) : null;
  const registration = {
    active: true,
    scope,
    pushManager: {
      getSubscription: async () => f.sub,
      async subscribe(options) {
        f.created.push(options);
        return (f.sub = subscription(endpoint + '-new', options.applicationServerKey));
      },
    },
  };
  const env = {
    URL,
    atob,
    AbortController,
    DOMException,
    setTimeout,
    clearTimeout,
    Date: { now: () => f.now },
    location: new URL('index.html', scope),
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, value),
      removeItem: (key) => entries.delete(key),
    },
    DayfoldConfig: project,
    DayModel,
    DayStore,
    DaySync: {
      forget: async (key) => assert.equal(key, account),
      // Run the real sync engine with the linked account's journal in memory.
      create: (options) =>
        sync.create({
          ...options,
          pollMs: 0,
          storage: async () => ({ revision: 1, base: planner, pending: null }),
        }),
    },
    DayAuth: {
      AuthClient: class {
        onAuthStateChange() {}
        async initialize() {
          return {};
        }
        async getSession() {
          return { data: { session: { user: { id: 'tester' }, access_token: 'test-token' } } };
        }
        async signOut() {
          return {};
        }
      },
    },
    async fetch(url, request) {
      const name = url.split('/').pop();
      f.calls.push([name, JSON.parse(request.body), request.headers.Authorization]);
      if (name === 'dayfold_subscribe') await f.holdRegistration;
      const status = name === 'dayfold_subscribe' ? f.status : 200;
      const value = {
        dayfold_premium: premium,
        dayfold_read: { revision: 1, planner },
        dayfold_subscribe: true,
        dayfold_unsubscribe: true,
      }[name];
      return { status, ok: status === 200, json: async () => value };
    },
    navigator: { serviceWorker: { getRegistration: async () => registration } },
    PushManager: class {},
    Notification: {
      permission: optedIn ? 'granted' : 'default',
      async requestPermission() {
        f.prompts++;
        return (this.permission = 'granted');
      },
    },
  };
  env.window = env;
  runInNewContext(source, env);
  f.cloud = env.DayCloud.create({
    source() {},
    busy: () => false,
    onUpdate() {},
    onNotice: (message) => f.notices.push(message),
  });
  f.refresh = async (elapsed) => {
    f.now += elapsed;
    await f.cloud.run();
    await settle();
  };
  await f.cloud.start();
  await settle();
  assert.equal(f.cloud.current().active, true);
  assert.equal(f.cloud.current().status.state, premium ? 'synced' : 'locked');
  return f;
}

test('only explicit opt-in requests permission and sends the browser subscription', async () => {
  const f = await fixture();
  assert.equal(f.prompts, 0);
  assert.equal(f.created.length, 0);
  assert.equal(f.cloud.current().pushEnabled, false);
  assert.deepEqual(f.args('dayfold_subscribe'), []);
  await f.cloud.subscribe();
  assert.equal(f.prompts, 1);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].userVisibleOnly, true);
  assert.deepEqual(Buffer.from(f.created[0].applicationServerKey), bytes);
  assert.deepEqual(f.args('dayfold_subscribe'), [{ subscription: f.sub.toJSON() }]);
  assert.equal(f.entries.get(account + '.endpoint'), f.sub.endpoint);
  assert.equal(f.entries.get(account + '.push'), 'yes');
  assert.equal(f.cloud.current().pushEnabled, true);
  assert.equal(f.entries.get(otherAccount + '.endpoint'), otherEndpoint);
});

test('a linked Premium session restores the same device after sync, without prompting or polling each minute', async () => {
  const f = await fixture({ optedIn: true });
  assert.deepEqual(
    f.calls.map(([name]) => name),
    ['dayfold_premium', 'dayfold_read', 'dayfold_subscribe'],
  );
  assert.ok(f.calls.every(([, , header]) => header === 'Bearer test-token'));
  assert.deepEqual(f.args('dayfold_subscribe'), [{ subscription: f.sub.toJSON() }]);
  assert.equal(f.cloud.current().pushEnabled, true);
  await f.refresh(60_000);
  assert.equal(f.args('dayfold_subscribe').length, 1);
  await f.refresh(6 * 3_600_000);
  assert.equal(f.args('dayfold_subscribe').length, 2);
  assert.equal(f.prompts, 0);
  assert.equal(f.created.length, 0);
});

test('an endpoint mismatch removes only the saved account endpoint and leaves another device alone', async () => {
  const f = await fixture({ optedIn: true, browser: otherEndpoint });
  assert.deepEqual(f.args('dayfold_unsubscribe'), [{ endpoint }]);
  assert.deepEqual(f.args('dayfold_subscribe'), []);
  assert.deepEqual(f.removed, []);
  assert.equal(f.sub.endpoint, otherEndpoint);
  assert.equal(f.entries.has(account + '.push'), false);
  assert.equal(f.entries.has(account + '.endpoint'), false);
  assert.equal(f.entries.get(otherAccount + '.endpoint'), otherEndpoint);
  assert.equal(f.entries.get(otherAccount + '.push'), 'yes');
  assert.equal(f.cloud.current().pushEnabled, false);
});

test('VAPID rotation retires the old endpoint and requires fresh opt-in', async () => {
  const f = await fixture({ optedIn: true, rotated: true });
  assert.deepEqual(f.args('dayfold_unsubscribe'), [{ endpoint }]);
  assert.deepEqual(f.removed, [endpoint]);
  assert.equal(f.prompts, 0);
  assert.deepEqual(f.args('dayfold_subscribe'), []);
  assert.equal(f.cloud.current().pushEnabled, false);
  await f.cloud.subscribe();
  assert.deepEqual(Buffer.from(f.created[0].applicationServerKey), bytes);
  assert.deepEqual(f.args('dayfold_subscribe'), [{ subscription: f.sub.toJSON() }]);
  assert.equal(f.cloud.current().pushEnabled, true);
});

test('transient verification failure retains opt-in and retries on a later sync', async () => {
  const f = await fixture({ optedIn: true, status: 503 });
  assert.equal(f.cloud.current().pushEnabled, false);
  assert.equal(f.entries.get(account + '.push'), 'yes');
  assert.equal(f.notices.length, 1);
  f.status = 200;
  await f.refresh(10_000);
  assert.equal(f.args('dayfold_subscribe').length, 1);
  await f.refresh(60_000);
  assert.equal(f.args('dayfold_subscribe').length, 2);
  assert.equal(f.cloud.current().pushEnabled, true);
  assert.deepEqual(f.removed, []);
  assert.equal(f.prompts, 0);
});

test('failed opt-in cleans up the new browser subscription and leaves alerts off', async () => {
  const f = await fixture({ status: 503 });
  await assert.rejects(f.cloud.subscribe(), { status: 503 });
  assert.deepEqual(f.removed, [endpoint + '-new']);
  assert.equal(f.cloud.current().pushEnabled, false);
  assert.equal(f.entries.has(account + '.push'), false);
  assert.equal(f.entries.has(account + '.endpoint'), false);
});

test('unsubscribe removes the server endpoint when the browser subscription vanished', async () => {
  const f = await fixture({ optedIn: true });
  f.sub = null;
  await f.cloud.unsubscribe();
  assert.deepEqual(f.args('dayfold_unsubscribe'), [{ endpoint }]);
  assert.equal(f.entries.has(account + '.push'), false);
  assert.equal(f.entries.has(account + '.endpoint'), false);
  assert.equal(f.cloud.current().pushEnabled, false);
});

test('sign-out waits for a pending device refresh, then retires the endpoint', async () => {
  const f = await fixture({ optedIn: true });
  const held = Promise.withResolvers();
  f.holdRegistration = held.promise;
  await f.refresh(6 * 3_600_000);
  assert.equal(f.args('dayfold_subscribe').length, 2);
  const signingOut = f.cloud.signOut();
  await settle();
  assert.equal(f.cloud.current().signingOut, true);
  assert.deepEqual(f.args('dayfold_unsubscribe'), []);
  held.resolve();
  await signingOut;
  assert.deepEqual(f.args('dayfold_unsubscribe'), [{ endpoint }]);
  assert.deepEqual(f.removed, [endpoint]);
  assert.equal(f.cloud.current().pushEnabled, false);
  assert.equal(f.cloud.current().active, false);
  assert.equal(f.entries.has(account + '.endpoint'), false);
  assert.equal(f.entries.get(otherAccount + '.endpoint'), otherEndpoint);
});

test('free sessions cannot register a device or refresh a former Premium enrollment', async () => {
  for (const optedIn of [false, true]) {
    const f = await fixture({ premium: false, optedIn });
    await assert.rejects(f.cloud.subscribe(), { code: 'premium' });
    assert.deepEqual(
      f.calls.map(([name]) => name),
      ['dayfold_premium'],
    );
    assert.equal(f.prompts, 0);
    assert.equal(f.created.length, 0);
    if (optedIn) {
      await f.cloud.unsubscribe();
      assert.deepEqual(f.args('dayfold_unsubscribe'), [{ endpoint }]);
      assert.deepEqual(f.removed, [endpoint]);
    }
  }
});
