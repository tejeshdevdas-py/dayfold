// One snapshot per origin. A store instance remembers what its tab last read.
(function () {
  'use strict';

  const guestKey = 'dayfold.v1';
  // Only omit fields whose missing value has identical semantics in model.js.
  // Small planners retain the original portable JSON representation.
  const defaults = {
    notes:'',projectId:'',when:'inbox',evening:false,time:'',reminder:null,timeZone:'',
    deadline:'',repeat:'none',cycle:null,completed:'',deleted:'',sample:false,nextId:'',
    monthDay:0,priority:'auto',stage:'todo',quadrant:'',estimate:0,spent:0
  };
  const emptyArrays = new Set(['checklist','tags','depends','files']);
  function compact(plan) {
    if(!Array.isArray(plan?.tasks)||plan.tasks.length<3000)return plan;
    return {...plan,tasks:plan.tasks.map(t=>{
      const row={};
      for(const field of Object.keys(t)){
        if((Object.hasOwn(defaults,field)&&t[field]===defaults[field])||
          (emptyArrays.has(field)&&Array.isArray(t[field])&&!t[field].length))continue;
        row[field]=t[field];
      }
      return row;
    })};
  }
  const packed='DF4:';
  function serialize(state){
    const raw=JSON.stringify(compact(state));
    if(raw.length<1500000||!globalThis.DayPack)return raw;
    const compressed=packed+DayPack.compressToUTF16(raw);
    return compressed.length<raw.length?compressed:raw;
  }
  function parse(raw){
    if(raw.startsWith(packed)){
      const value=globalThis.DayPack?.decompressFromUTF16(raw.slice(packed.length));
      if(!value)throw new Error('Could not decompress the planner.');
      return JSON.parse(value);
    }
    return JSON.parse(raw);
  }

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
        const state = validate(parse(raw));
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
        raw = serialize(clean);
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
      const recovery=damaged!==undefined;
      snapshot = raw;
      damaged = undefined;
      if (typeof expected==='string' && expected!==raw && !recovery && globalThis.DayHistory) {
        DayHistory.record(key,expected);
      }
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

  globalThis.DayStore = { create, parse, compact, serialize };
  if (typeof module !== 'undefined') module.exports = globalThis.DayStore;
})();
