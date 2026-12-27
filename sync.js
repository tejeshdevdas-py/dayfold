// The planner remains local. This journal stores only account-specific sync
// checkpoints. No auth tokens or identifiers are inferred from the planner.
(function () {
  'use strict';

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const index = (items) => new Map(items.map((item) => [item.id, item]));
  const sortedKeys = (...items) => [...new Set(items.flatMap(Object.keys))].sort();
  const settings = (obj) => Object.fromEntries(sortedKeys(obj).map((key) => [key, obj[key]]));
  const clean = (validate, value) => {
    const planner = validate(value);
    planner.settings = settings(planner.settings);
    return planner;
  };

  // Use the common items as anchors. Preserve each side's insertion order,
  // breaking ties in a shared gap by ID, independently of which device syncs.
  function order(base, local, remote, kept, conflict, possible) {
    const shared = new Set([...local.keys()].filter((id) => kept.has(id) && remote.has(id)));
    const anchors = (map) => [...map.keys()].filter((id) => shared.has(id));
    const a = anchors(base);
    const b = anchors(local);
    const c = anchors(remote);
    let spine = b;
    if (!same(b, c)) {
      const uncertain = possible && !same(a, anchors(possible));
      if (!uncertain && same(a, b)) spine = c;
      else if ((uncertain || !same(a, c)) && conflict() === 'remote') spine = c;
    }

    function gaps(map) {
      const byAnchor = new Map();
      let prev = '';
      for (const id of map.keys()) {
        if (shared.has(id)) prev = id;
        else if (kept.has(id)) {
          if (!byAnchor.has(prev)) byAnchor.set(prev, []);
          byAnchor.get(prev).push(id);
        }
      }
      return byAnchor;
    }
    const left = gaps(local);
    const right = gaps(remote);
    const result = [];
    for (const anchor of ['', ...spine]) {
      if (anchor) result.push(kept.get(anchor));
      const runs = [left.get(anchor), right.get(anchor)].filter(Boolean);
      if (runs.length === 2 && runs[0][0] > runs[1][0]) runs.reverse();
      for (const run of runs) for (const id of run) result.push(kept.get(id));
    }
    return result;
  }

  // Inputs are validated snapshots. Missing records mean permanent deletions,
  // not "no opinion". Never return a partially resolved planner to the caller.
  function merge(base, local, remote, choice, possible) {
    const conflicts = [];
    const preferRemote = choice === 'remote';
    const pick = (a, b, c, clash, alternate) => {
      if (same(b, c)) return b;
      // When the server advanced more than once after a lost response, either
      // baseline could be correct. Require a choice only where that matters.
      if (!possible || same(a, alternate)) {
        if (same(a, c)) return b;
        if (same(a, b)) return c;
      }
      clash();
      return preferRemote ? c : b;
    };

    function collection(name, kind) {
      const a = index(base[name]);
      const b = index(local[name]);
      const c = index(remote[name]);
      const uncertain = possible && index(possible[name]);
      const kept = new Map();
      const skip = new Set();
      const ids = [...new Set([...b.keys(), ...c.keys()])].sort();
      for (const id of ids) {
        const old = a.get(id);
        const left = b.get(id);
        const right = c.get(id);
        const other = uncertain?.get(id);
        let overlap = false;
        const clash = () => {
          overlap = true;
        };
        let result;
        const changedLife = (item) => !item || old.deleted !== item.deleted || old.nextId !== item.nextId;
        if (!old || changedLife(left) || changedLife(right) || (uncertain && changedLife(other))) {
          // A completion can create an entire series. Resolve the parent and
          // any new descendants as a unit to avoid orphaning duplicate repeats.
          result = pick(old, left, right, clash, other);
          if (overlap && kind === 'task') {
            const losing = preferRemote ? b : c;
            const winning = preferRemote ? c : b;
            let next = losing.get(id)?.nextId;
            while (next && !a.has(next) && !uncertain?.has(next) && !winning.has(next) && !skip.has(next)) {
              skip.add(next);
              next = losing.get(next)?.nextId;
            }
          }
        } else {
          result = {};
          // A schedule and its repeat rule must remain valid together.
          const schedule = ['when', 'repeat', 'cycle', 'monthDay', 'time', 'evening', 'reminder', 'timeZone'];
          const fields = Object.keys(old);
          for (const field of fields) {
            if (schedule.includes(field)) continue;
            result[field] = pick(old[field], left[field], right[field], clash, other?.[field]);
          }
          if (kind === 'task') {
            const group = (task) => schedule.map((field) => task[field]);
            const values = pick(group(old), group(left), group(right), clash, other && group(other));
            schedule.forEach((field, i) => {
              result[field] = values[i];
            });
          }
          result = Object.fromEntries(fields.map((field) => [field, result[field]]));
        }
        if (overlap) {
          const item = left || right;
          conflicts.push({ kind, id, label: item.title || item.name });
        }
        if (result) kept.set(id, result);
      }
      for (const id of skip) kept.delete(id);
      return order(
        a,
        b,
        c,
        kept,
        () => {
          conflicts.push({
            kind: 'order',
            id: name,
            label: kind === 'task' ? 'Task order' : 'Project order',
          });
          return choice;
        },
        uncertain,
      );
    }

    let projects = collection('projects', 'project');
    let mergedTasks = collection('tasks', 'task');
    // Independent imports may give a project and a task the same ID.
    const projectIds = new Set(projects.map((p) => p.id));
    const preferred = index((preferRemote ? remote : local).projects);
    const discard = new Set();
    mergedTasks = mergedTasks.filter((task) => {
      if (!projectIds.has(task.id)) return true;
      conflicts.push({ kind: 'identity', id: task.id, label: task.title });
      if (preferred.has(task.id)) return false;
      discard.add(task.id);
      return true;
    });
    projects = projects.filter((p) => !discard.has(p.id));
    const ids = new Set(projects.map((p) => p.id));
    let tasks = mergedTasks.map((task) =>
      task.projectId && !ids.has(task.projectId) ? { ...task, projectId: '' } : task,
    );
    if (tasks.some((t) => t.depends?.length)) {
      const model = globalThis.DayModel;
      tasks = model.unlinkMissing(tasks);
      try {
        model.checkLinks(tasks);
      } catch {
        // Two individually valid graphs can form a cycle when combined.
        conflicts.push({ kind: 'links', id: 'depends', label: 'Task prerequisites' });
        const preferred = index((preferRemote ? remote : local).tasks);
        tasks = model.unlinkMissing(
          tasks.map((t) => ({ ...t, depends: preferred.get(t.id)?.depends || [] })),
        );
      }
    }
    const combinedBytes = tasks.reduce(
      (n, t) => n + (t.files?.reduce((bytes, f) => bytes + f.size, 0) || 0),
      0,
    );
    if (combinedBytes > globalThis.DayModel.plannerFileLimit) {
      // Both planners fit separately. Let the user choose the attachment
      // collection without throwing away independent task or note edits.
      conflicts.push({
        kind: 'files',
        id: 'files',
        label: 'All attachments (combined size exceeds 1.5 MB)',
      });
      const source = index((preferRemote ? remote : local).tasks);
      tasks = tasks.map((t) => ({ ...t, files: source.get(t.id)?.files || [] }));
    }
    const preferences = {};
    for (const key of sortedKeys(base.settings, local.settings, remote.settings)) {
      const read = (obj) => (Object.hasOwn(obj, key) ? obj[key] : undefined);
      const value = pick(
        read(base.settings),
        read(local.settings),
        read(remote.settings),
        () => {
          conflicts.push({ kind: 'setting', id: key, label: key });
        },
        possible && read(possible.settings),
      );
      if (value !== undefined) preferences[key] = value;
    }
    const unresolved = conflicts.length && !['local', 'remote'].includes(choice);
    return {
      planner: unresolved ? null : { version: 1, projects, tasks, settings: preferences },
      conflicts,
    };
  }

  // Keep transactions short. No transaction stays open across a network call.
  function journal(key, method, value) {
    return new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open('dayfold.sync', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('accounts');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction('accounts', method === 'get' ? 'readonly' : 'readwrite');
          const records = tx.objectStore('accounts');
          const op = method === 'put' ? records.put(value, key) : records[method](key);
          tx.oncomplete = () => resolve(op.result);
          tx.onabort = () => reject(tx.error);
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    });
  }

  function checkKey(key) {
    if (typeof key !== 'string' || !key.trim()) throw new TypeError('Missing account key.');
  }

  // A shared account has one journal, even if several tabs are running.
  function locked(key, signal, fn) {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request('dayfold.sync:' + key, { signal }, fn) : fn();
  }

  function forget(key) {
    checkKey(key);
    return locked(key, undefined, () => journal(key, 'delete'));
  }

  function create({
    key,
    validate,
    read,
    hasLocal,
    apply,
    fetchRemote,
    writeRemote,
    onStatus = () => {},
    storage = journal,
    pollMs = 60_000,
  }) {
    checkKey(key);
    const normalize = (value) => (value === null ? null : clean(validate, value));
    const current = () => (hasLocal && !hasLocal() ? null : normalize(read()));
    let status = { state: 'stopped', message: 'Sync is off.' };
    let controller, running, timer, prompt, decision;
    let queued = false;
    let attempts = 0;

    function report(state, message, extra) {
      status = { state, message, ...extra };
      onStatus(status);
      return status;
    }

    async function cycle(signal, answer) {
      let phase = 'storage';
      const guard = () => signal.throwIfAborted();
      const save = async (record) => {
        guard();
        phase = 'storage';
        await storage(key, 'put', record);
        guard();
      };
      try {
        guard();
        const record = (await storage(key, 'get')) || { revision: 0, base: null, pending: null };
        guard();
        let base = normalize(record.base);
        const local = current();
        // Checkpoint before contacting the server, including when offline.
        // Never interpret missing local storage as "delete all my tasks".
        if (!local && base && !record.unbound) {
          record.unbound = true;
          await save(record);
        } else if (local) {
          const pending = !record.flight && same(local, base) ? null : local;
          if (!same(pending, record.pending)) {
            record.pending = pending;
            await save(record);
          }
        }

        phase = 'network';
        const response = await fetchRemote(signal);
        guard();
        phase = 'data';
        const { revision } = response;
        if (!Number.isSafeInteger(revision) || revision < 0) throw new Error();
        const remote = normalize(response.planner);
        if (
          remote &&
          base &&
          (revision < record.revision || (revision === record.revision && !same(base, remote)))
        )
          throw new Error();

        // The last upload may have committed just before losing connectivity.
        // Recognize that checkpoint before merging any subsequent offline edits.
        let possible;
        if (record.flight && revision > record.revision) {
          if (same(remote, record.flight)) base = remote;
          else if (revision > record.revision + 1) possible = normalize(record.flight);
        }
        phase = 'storage';
        // A tab may have switched planners or edited while the read was in
        // flight. Re-checkpoint before presenting any destructive choice.
        if (!same(local, current())) return null;
        const snapshot = { local, remote, base, revision, possible };
        // On first upload the account store starts empty. The app copies the
        // user's chosen planner into it only AFTER the consent button is used.
        const firstCopy = answer?.choice === 'local' && answer.snapshot.local === null && !remote;
        const compared = firstCopy ? { ...snapshot, local: null } : snapshot;
        const allowed = answer && same(answer.snapshot, compared) ? answer.choice : null;
        let next;
        if (!base || !remote || !local || record.unbound) {
          if (remote && allowed === 'remote') next = remote;
          else if (!remote && local && allowed === 'local') next = local;
          else {
            if (base && !record.unbound) {
              record.unbound = true;
              await save(record);
            }
            prompt = snapshot;
            return report('consent', remote ? 'Download your cloud planner?' : 'Upload this planner?', {
              hasRemote: !!remote,
              hasLocal: !!local,
              hasPending: !!record.pending,
              localCount: local?.tasks.length || 0,
              remoteCount: remote?.tasks.length || 0,
            });
          }
        } else if (!possible && same(base, remote)) next = local;
        else if ((!possible && same(base, local)) || same(local, remote)) next = remote;
        else {
          phase = 'data';
          const result = merge(base, local, remote, allowed, possible);
          if (!result.planner) {
            prompt = snapshot;
            return report('conflict', 'Choose which conflicting edits to keep.', {
              conflicts: result.conflicts,
            });
          }
          next = normalize(result.planner);
        }

        phase = 'storage';
        if (!same(local, next)) {
          const applied = await apply(next, local, signal);
          guard();
          if (!applied) return report('pending', 'Finish your edits to continue syncing.');
        }

        const upload = !same(next, remote);
        if (!upload) {
          if (
            record.revision !== revision ||
            record.pending ||
            record.flight ||
            !record.base ||
            record.unbound
          ) {
            await save({ revision, base: remote, pending: null });
          }
        } else {
          // Persist both sides of the compare-and-set before sending it.
          // A failed CAS must re-read and merge, never overwrite a newer revision.
          await save({ revision, base: remote, pending: next, flight: next });
          if (!same(current(), next)) {
            await save({ revision, base: remote, pending: next });
            return null;
          }
          phase = 'network';
          const reply = await writeRemote(revision, next, signal);
          guard();
          phase = 'data';
          if (reply?.ok === false) {
            await save({ revision, base: remote, pending: next });
            return null;
          }
          if (reply?.ok !== true || !Number.isSafeInteger(reply.revision) || reply.revision <= revision) {
            throw new Error();
          }
          await save({ revision: reply.revision, base: next, pending: null });
        }
        if (!same(current(), next)) return null;
        return report('synced', 'Up to date.');
      } catch (error) {
        if (signal.aborted) return status;
        if (phase === 'network') {
          if (error?.code === 'sealed') {
            return report('error', 'Unlock your encrypted planner in Settings → Privacy & history.', { code: 'sealed' });
          }
          if (error?.code === 'premium') {
            return report('locked', 'Premium access is required to sync.', { code: 'premium' });
          }
          if (error?.status === 401 || error?.status === 403 || error?.code === 'auth') {
            return report('error', 'Sign in again to sync.', { code: 'auth' });
          }
          if (error?.status >= 400 && error.status < 500 && error.status !== 429) {
            return report('error', 'The server rejected the sync request.', { code: 'server' });
          }
          return report('offline', 'Sync unavailable. Your changes are on this device. Retrying soon.');
        }
        return phase === 'data'
          ? report('error', 'Could not verify the cloud planner. Sync paused.', { code: 'data' })
          : report('error', 'Could not access local planner storage. Sync paused.', { code: 'storage' });
      }
    }

    function schedule() {
      const { state } = status;
      if (!pollMs || !['offline', 'pending', 'synced'].includes(state)) return;
      if (state !== 'offline') attempts = 0;
      const delay = state === 'synced' ? pollMs : Math.min(pollMs, 5000 * 2 ** Math.min(attempts++, 5));
      timer = setTimeout(run, delay);
      timer.unref?.();
    }

    async function drain(signal) {
      try {
        do {
          queued = false;
          const answer = decision;
          decision = prompt = undefined;
          report('syncing', 'Syncing…');
          await locked(key, signal, async () => {
            // Bound contention even if another device is continuously writing.
            for (let i = 0; i < 3; i++) {
              const result = await cycle(signal, i ? null : answer);
              if (result || signal.aborted) return;
            }
            report('pending', 'Your planner changed during sync. Retrying soon.');
          });
        } while (queued && !signal.aborted);
      } catch {
        if (!signal.aborted) report('error', 'Cannot coordinate sync across tabs.', { code: 'storage' });
      } finally {
        if (!signal.aborted) {
          running = undefined;
          schedule();
        }
      }
      return status;
    }

    function run() {
      if (!controller) return Promise.resolve(status);
      clearTimeout(timer);
      queued = true;
      const { signal } = controller;
      return (running ||= Promise.resolve().then(() => (signal.aborted ? status : drain(signal))));
    }

    function resume() {
      // Re-rendering a consent prompt on focus can interrupt the user's
      // response. resolve() always fetches and checks the presented data again.
      if (!prompt && status.state !== 'locked') run();
    }

    function start() {
      if (!controller) {
        controller = new AbortController();
        globalThis.addEventListener?.('online', resume);
        globalThis.addEventListener?.('focus', resume);
      }
      return run();
    }

    function stop() {
      controller?.abort();
      controller = running = decision = prompt = undefined;
      globalThis.removeEventListener?.('online', resume);
      globalThis.removeEventListener?.('focus', resume);
      clearTimeout(timer);
      return report('stopped', 'Sync is off.');
    }

    function resolve(choice) {
      if (!prompt || !['remote', 'local'].includes(choice)) return Promise.resolve(status);
      decision = { snapshot: prompt, choice };
      return run();
    }

    async function backup() {
      if (!controller) return null;
      const { signal } = controller;
      const record = await storage(key, 'get');
      return signal.aborted ? null : normalize(record?.pending ?? null);
    }

    // The local snapshot stays writable while locked. The next explicit
    // recheck checkpoints the latest edits before reaching the network.
    const mark = () => (status.state === 'locked' ? Promise.resolve(status) : run());
    return { start, stop, run, mark, resolve, backup, getStatus: () => status };
  }

  globalThis.DaySync = Object.freeze({ create, merge, forget });
  if (typeof module !== 'undefined') module.exports = globalThis.DaySync;
})();
