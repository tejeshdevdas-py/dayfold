// One snapshot per origin. A store instance remembers what its tab last read.
(function () {
  'use strict';

  const guestKey = 'dayfold.v1';

  function failure(code, message, cause) {
    return Object.assign(new Error(message, { cause }), { code });
  }

  function create(storage, validate, key = guestKey) {
    let snapshot = null;
    let damaged;

    function read() {
      try {
        return storage.getItem(key);
      } catch (cause) {
        throw failure('unavailable', 'Allow site storage to open your planner.', cause);
      }
    }

    function load() {
      // Failed reads must not authorize a subsequent overwrite.
      snapshot = damaged = undefined;
      const raw = read();
      if (raw === null) {
        snapshot = null;
        return null;
      }
      try {
        const state = validate(JSON.parse(raw));
        snapshot = raw;
        return state;
      } catch (cause) {
        damaged = raw;
        const error = failure(
          'corrupt',
          'Could not read the saved planner. Download a copy before restoring.',
          cause,
        );
        error.raw = raw;
        throw error;
      }
    }

    function write(state, expected) {
      let clean, raw;
      try {
        clean = validate(state);
        raw = JSON.stringify(clean);
      } catch (cause) {
        throw failure('invalid', cause?.message || 'Check the planner data and try again.', cause);
      }

      // Compare just before the single atomic setItem. Do not retry stale edits.
      if (expected === undefined || read() !== expected) {
        throw failure('stale', 'Your planner changed. Reload the latest version before saving.');
      }
      try {
        storage.setItem(key, raw);
      } catch (cause) {
        if (cause?.name === 'QuotaExceededError') {
          throw failure('quota', 'Storage is full. Free up space and try saving again.', cause);
        }
        throw failure('unavailable', 'Allow site storage to save your changes.', cause);
      }
      snapshot = raw;
      damaged = undefined;
      return clean;
    }

    function recover(raw, replacement) {
      if (typeof raw !== 'string' || raw !== damaged) {
        throw failure('stale', 'Load the damaged planner again before restoring.');
      }
      return write(replacement, raw);
    }

    function watch(target, callback) {
      function onStorage(event) {
        if (event.storageArea && event.storageArea !== storage) return;
        // A null key means another tab cleared the entire storage area.
        if (event.key === key || event.key === null) callback();
      }
      target.addEventListener('storage', onStorage);
      return () => target.removeEventListener('storage', onStorage);
    }

    return { key, load, save: (state) => write(state, snapshot), recover, watch };
  }

  globalThis.DayStore = { create };
  if (typeof module !== 'undefined') module.exports = globalThis.DayStore;
})();
