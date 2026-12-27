// Auth and transport only run for opted-in users. The local planner and each
// account use separate keys. An auth change must never migrate a guest planner.
(() => {
  'use strict';
  const configKey = 'dayfold.project.v2';
  const hostPattern = /^https:\/\/[a-z0-9]{12,32}\.supabase\.co$/;
  let loaded;
  function loadAuth() {
    if (globalThis.DayAuth) return Promise.resolve();
    return (loaded ||= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = './vendor/auth.js';
      s.onload = resolve;
      s.onerror = () => {
        loaded = null;
        reject(new Error('Could not load sign-in. Reconnect and reload Dayfold.'));
      };
      document.head.append(s);
    }));
  }
  function config(input) {
    const url = String(input.url || '')
      .trim()
      .replace(/\/$/, '');
    const publishableKey = String(input.publishableKey || '').trim();
    const vapidKey = String(input.vapidKey || '').trim();
    if (!hostPattern.test(url)) throw new Error('Enter your HTTPS project URL ending in .supabase.co.');
    if (!/^sb_publishable_[a-zA-Z0-9_-]{16,160}$/.test(publishableKey))
      throw new Error('Use the public key starting with sb_publishable_. Never use a secret key.');
    if (vapidKey && !/^B[a-zA-Z0-9_-]{86}$/.test(vapidKey))
      throw new Error('Enter the 87-character public Web Push key or leave it empty.');
    return { url, publishableKey, vapidKey, google: input.google === true };
  }
  function lock(operation) {
    if (navigator.locks && location.protocol !== 'file:')
      return navigator.locks.request('dayfold.v1', operation);
    return Promise.resolve().then(operation);
  }
  function comparable(input) {
    if (input === null) return null;
    const state = DayModel.validate(input);
    state.settings = Object.fromEntries(
      Object.entries(state.settings).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    return JSON.stringify(state);
  }
  function personal(guest) {
    const tasks = DayModel.unlinkMissing(guest.tasks.filter((t) => !t.sample));
    return {
      ...guest,
      tasks,
      projects: guest.projects
        .filter((p) => !p.sample || tasks.some((t) => t.projectId === p.id))
        .map((p) => ({ ...p, sample: false })),
    };
  }
  const redirect = () => location.origin + location.pathname;
  const errorWithStatus = (status, message) => Object.assign(new Error(message), { status });

  function create({ source, busy, onUpdate, onNotice }) {
    let project,
      auth,
      initializing,
      account,
      engine,
      status = { state: 'stopped' },
      authKey;
    let pushEnabled = false,
      signingOut = false,
      autoPrompt = false;
    const guest = () => DayStore.create(localStorage, DayModel.validate).load();
    function current() {
      return {
        configured: !!project,
        host: project?.url,
        managed: !!DayfoldConfig.url,
        google: project?.google,
        premium: account?.premium === true,
        canPush: !!project?.vapidKey,
        pushEnabled,
        email: account?.email,
        active: !!account?.active,
        signingOut,
        status,
      };
    }
    function update() {
      onUpdate(current());
    }
    function getStore(key) {
      return DayStore.create(localStorage, DayModel.validate, key);
    }
    function valid(owner) {
      return account === owner && owner != null;
    }
    function sessionError() {
      return errorWithStatus(401, 'Sign in again to continue.');
    }
    function premiumRequired(owner) {
      if (valid(owner)) owner.premium = false;
      return Object.assign(new Error('Premium access is required for cloud sync and background alerts.'), {
        code: 'premium',
      });
    }
    async function rpc(owner, name, args = {}, signal) {
      if (!valid(owner)) throw sessionError();
      const { data, error } = await auth.getSession();
      if (error || !valid(owner) || data.session?.user.id !== owner.id) throw sessionError();
      const controller = new AbortController();
      const abort = () => controller.abort();
      const timer = setTimeout(abort, 18000);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
        const result = await fetch(project.url + '/rest/v1/rpc/' + name, {
          method: 'POST',
          headers: {
            apikey: project.publishableKey,
            Authorization: 'Bearer ' + data.session.access_token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(args),
          signal: controller.signal,
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        });
        if (result.status === 403 && ['dayfold_read', 'dayfold_write', 'dayfold_subscribe'].includes(name))
          throw premiumRequired(owner);
        if (!result.ok)
          throw errorWithStatus(
            result.status,
            'The project rejected the request. Check that the Dayfold database is installed.',
          );
        const value = await result.json();
        if (!valid(owner)) throw sessionError();
        return value;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      }
    }
    // Verify new sessions before fetching a snapshot. All subsequent requests
    // also enforce access in PostgreSQL, including changes made by older clients.
    async function readCloud(owner, signal) {
      if (!owner.premium) {
        const access = await rpc(owner, 'dayfold_premium', {}, signal);
        if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
        if (access !== true) throw premiumRequired(owner);
        owner.premium = true;
      }
      return rpc(owner, 'dayfold_read', {}, signal);
    }
    async function exportCloud() {
      const planner = await rpc(account, 'dayfold_export');
      return planner === null ? null : DayModel.validate(planner);
    }
    function activate(owner) {
      if (!valid(owner) || owner.active || busy() || !localStorage.getItem(owner.key)) return;
      owner.active = true;
      source(owner.key);
    }
    function detach() {
      const previous = account;
      account = undefined;
      if (previous && localStorage.getItem(previous.key + '.push') === 'yes') {
        const endpoint = localStorage.getItem(previous.key + '.endpoint');
        localStorage.removeItem(previous.key + '.push');
        localStorage.removeItem(previous.key + '.endpoint');
        // Expired sessions cannot call the RPC. Invalidate this exact browser
        // endpoint and leave a newer account's replacement alone.
        navigator.serviceWorker
          ?.getRegistration()
          .then(async (reg) => {
            if (reg?.scope !== new URL('./', location.href).href) return;
            const sub = await reg?.pushManager?.getSubscription();
            if (sub && sub.endpoint === endpoint) await sub.unsubscribe();
          })
          .catch(() => onNotice('Revoke notifications in browser settings to stop alerts.'));
      }
      const old = engine;
      engine = undefined;
      old?.stop();
      pushEnabled = false;
      status = { state: 'stopped' };
      if (previous?.active) source(null);
      update();
    }
    function sessionChanged(session) {
      if (signingOut) return;
      const user = session?.user;
      if (account && user?.id === account.id) return;
      if (account) detach();
      if (!user) return;
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(user.id)) throw sessionError();
      const key = authKey + '.planner.' + user.id;
      const owner = (account = { id: user.id, email: user.email || 'Signed in', key, active: false });
      const read = () => {
        if (!valid(owner)) throw sessionError();
        return getStore(key).load();
      };
      if (localStorage.getItem(key + '.linked') === 'yes') activate(owner);
      engine = DaySync.create({
        key,
        read,
        validate: DayModel.validate,
        fetchRemote: (signal) => readCloud(owner, signal),
        writeRemote: (revision, planner, signal) =>
          rpc(owner, 'dayfold_write', { expected_revision: revision, new_planner: planner }, signal),
        apply: (next, expected, signal) =>
          lock(() => {
            if (!valid(owner) || signal.aborted || busy()) return false;
            const store = getStore(key);
            if (comparable(store.load()) !== comparable(expected)) return false;
            store.save(next);
            if (owner.active) source(key);
            return true;
          }),
        onStatus: (s) => {
          if (!valid(owner)) return;
          status = s;
          if (s.state === 'synced') {
            owner.synced = localStorage.getItem(key);
            localStorage.setItem(key + '.linked', 'yes');
            activate(owner);
          }
          update();
          if (s.state === 'consent' && autoPrompt && !busy()) {
            autoPrompt = false;
            onNotice('Choose which planner to sync.');
          }
        },
      });
      if (project.vapidKey && localStorage.getItem(key + '.push') === 'yes') {
        checkPush(owner).catch(() => {});
      }
      engine.start();
      update();
    }
    async function initialize() {
      if (!project) return;
      if (auth) return;
      return (initializing ||= (async () => {
        await loadAuth();
        authKey = 'dayfold.auth.' + project.url.split('.')[0].slice(8);
        const client = new DayAuth.AuthClient({
          url: project.url + '/auth/v1',
          headers: { apikey: project.publishableKey },
          storageKey: authKey,
          persistSession: true,
          autoRefreshToken: true,
          flowType: 'pkce',
          detectSessionInUrl: true,
        });
        auth = client;
        client.onAuthStateChange((event, session) => {
          // Supabase auth callbacks run under its session lock.
          setTimeout(() => {
            if (auth !== client) return;
            try {
              sessionChanged(session);
            } catch (err) {
              onNotice(err.message);
            }
          }, 0);
        });
        const { error } = await client.initialize();
        if (error) throw new Error('Could not complete sign-in. Request a fresh link on this device.');
        const { data } = await client.getSession();
        if (client === auth) sessionChanged(data.session);
      })().finally(() => {
        initializing = null;
      }));
    }
    async function start() {
      if (!['http:', 'https:'].includes(location.protocol)) return;
      const selected = DayfoldConfig.url
        ? DayfoldConfig
        : JSON.parse(localStorage.getItem(configKey) || 'null');
      if (!selected) return;
      project = config(selected);
      const returning = new URL(location.href).searchParams.has('code');
      autoPrompt = returning;
      const key = 'dayfold.auth.' + project.url.split('.')[0].slice(8);
      if (returning || localStorage.getItem(key)) await initialize();
      update();
    }
    function configure(input) {
      if (account || DayfoldConfig.url) throw new Error('Sign out before changing projects.');
      const next = config(input);
      localStorage.setItem(configKey, JSON.stringify(next));
      if (auth) {
        location.reload();
        return;
      }
      project = next;
      update();
    }
    async function signIn(email, token, google = false) {
      if (!project) throw new Error('Connect a Supabase project first.');
      await initialize();
      if (account) return;
      autoPrompt = true;
      let response;
      if (google && project.google)
        response = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirect() } });
      else if (token) response = await auth.verifyOtp({ email, token, type: 'email' });
      else response = await auth.signInWithOtp({ email, options: { emailRedirectTo: redirect() } });
      if (response.error) {
        if (response.error.status === 429)
          throw new Error('Please wait before requesting another sign-in email.');
        throw new Error(
          token
            ? 'This code is invalid or expired. Request a new one.'
            : 'Email sign-in is unavailable. Check your connection and project email settings.',
        );
      }
      if (response.data?.session) sessionChanged(response.data.session);
    }
    async function choose(choice, reviewedGuest) {
      const owner = account;
      if (!owner || !engine || !['remote', 'local'].includes(choice)) return;
      if (!owner.premium) throw premiumRequired(owner);
      if (status.state === 'consent' && choice === 'local' && !status.hasLocal) {
        await lock(() => {
          if (!valid(owner)) throw sessionError();
          const store = getStore(owner.key);
          if (store.load() !== null)
            throw new Error('A planner appeared on this device. Refresh sync and review it first.');
          const local = guest();
          if (!local) throw new Error('Local data unavailable. Reload the page before connecting.');
          if (!reviewedGuest || comparable(reviewedGuest) !== comparable(local)) {
            update();
            throw new Error('The local planner changed. Review it before starting sync.');
          }
          store.save(personal(local));
        });
      }
      if (valid(owner)) await engine.resolve(choice);
    }
    function afterEdit() {
      if (account?.active) engine?.mark();
    }
    function onClose() {
      if (!account) return;
      if (!account.active && localStorage.getItem(account.key + '.linked') === 'yes') activate(account);
      if (status.state === 'pending') engine?.run();
    }
    async function checkPush(owner) {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg?.scope !== new URL('./', location.href).href) return;
      const sub = await reg?.pushManager?.getSubscription();
      if (!valid(owner)) return;
      pushEnabled = !!sub && Notification.permission === 'granted';
      if (!pushEnabled) localStorage.removeItem(owner.key + '.push');
      update();
    }
    async function subscribe() {
      const owner = account;
      if (!owner?.premium) throw premiumRequired(owner);
      if (!owner?.active || !project.vapidKey)
        throw new Error('Connect a planner and configure a public Web Push key first.');
      if (!navigator.serviceWorker || !window.PushManager || !window.Notification)
        throw new Error('Web Push is unavailable. On iPhone or iPad, open Dayfold from your Home Screen.');
      if ((await Notification.requestPermission()) !== 'granted')
        throw new Error('Allow notifications in your browser settings first.');
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active || reg.scope !== new URL('./', location.href).href)
        throw new Error('Reload Dayfold online to finish installing notifications.');
      const key = Uint8Array.from(atob(project.vapidKey.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) =>
        c.charCodeAt(0),
      );
      let sub = await reg.pushManager.getSubscription();
      if (sub && localStorage.getItem(owner.key + '.push') !== 'yes') {
        await sub.unsubscribe();
        sub = null;
      }
      sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      try {
        if ((await rpc(owner, 'dayfold_subscribe', { subscription: sub.toJSON() })) !== true)
          throw new Error('The server could not enable notifications.');
        localStorage.setItem(owner.key + '.endpoint', sub.endpoint);
        localStorage.setItem(owner.key + '.push', 'yes');
        pushEnabled = true;
        update();
      } catch (err) {
        await sub.unsubscribe().catch(() => {});
        if (err?.code === 'premium' && valid(owner)) await engine?.run();
        throw err;
      }
    }
    async function unsubscribe(owner = account) {
      if (!owner) return;
      const reg = await navigator.serviceWorker?.getRegistration();
      const sub =
        reg?.scope === new URL('./', location.href).href ? await reg?.pushManager?.getSubscription() : null;
      if (sub) {
        let failed = false;
        try {
          await rpc(owner, 'dayfold_unsubscribe', { endpoint: sub.endpoint });
        } catch {
          failed = true;
        }
        const removed = await sub.unsubscribe();
        if (!removed && (await reg.pushManager.getSubscription()))
          throw new Error('Unable to disable this device. Revoke notification access in browser settings.');
        if (failed) onNotice('Device unsubscribed. The server will discard the expired subscription.');
      }
      localStorage.removeItem(owner.key + '.push');
      localStorage.removeItem(owner.key + '.endpoint');
      pushEnabled = false;
      update();
    }
    function focusRunning() {
      try {
        return !!(account && JSON.parse(localStorage.getItem(account.key + '.focus.v1'))?.started);
      } catch {
        return false;
      }
    }
    async function signOut() {
      const owner = account;
      if (!owner) return;
      const expected = status.state === 'synced' ? owner.synced : localStorage.getItem(owner.key);
      const timerKey = owner.key + '.focus.v1';
      const expectedTimer = localStorage.getItem(timerKey);
      signingOut = true;
      try {
        if (pushEnabled || localStorage.getItem(owner.key + '.push') === 'yes') await unsubscribe(owner);
        engine?.stop();
        try {
          const result = await auth.signOut({ scope: 'local' });
          if (result.error) throw result.error;
        } catch {
          engine?.start();
          throw new Error('Sign-out could not finish. Reconnect and try again.');
        }
        try {
          // A second tab may have saved after confirmation, while logout was
          // in flight. Preserve its edits and journal for the next sign-in.
          const kept = await lock(() => {
            if (
              localStorage.getItem(owner.key) !== expected ||
              localStorage.getItem(timerKey) !== expectedTimer
            )
              return true;
            localStorage.removeItem(timerKey);
            localStorage.removeItem(owner.key + '.linked');
            localStorage.removeItem(owner.key);
            return false;
          });
          if (!kept) await DaySync.forget(owner.key);
          return { kept };
        } finally {
          // Only show the guest workspace after cleanup. Otherwise reloading
          // as soon as the guest appears can cancel the pending storage lock.
          detach();
        }
      } finally {
        signingOut = false;
      }
    }
    return {
      current,
      start,
      configure,
      signIn,
      signOut,
      focusRunning,
      subscribe,
      unsubscribe: () => unsubscribe(),
      choose,
      run: () => engine?.run(),
      exportCloud,
      afterEdit,
      onClose,
      backup: () => engine?.backup(),
      resetProject: () => {
        if (account || DayfoldConfig.url) return;
        localStorage.removeItem(configKey);
        location.reload();
      },
    };
  }
  globalThis.DayCloud = { create, config, personal };
  if (typeof module !== 'undefined') module.exports = globalThis.DayCloud;
})();
