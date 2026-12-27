// Scheduling aids and private, device-local reminders. Location and dictated
// audio never enter a planner backup, a shared task, or a Dayfold network request.
(() => {
  'use strict';
  const M = globalThis.DayModel || require('./model.js');
  const R = globalThis.DayReminders || require('./reminders.js');
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const active = (t) => t && !t.completed && !t.deleted && !t.sample;
  const minutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const clock = (n) =>
    String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  const dateLabel = (day) =>
    new Date(day).toLocaleDateString(globalThis.DayLanguage?.locale() || 'en', {
      timeZone: 'UTC',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });

  function windows(tasks, omit) {
    const slots = [],
      zone = R.zone();
    for (const t of tasks) {
      if (t.id === omit || t.completed || t.deleted || !t.time || !M.isDate(t.when)) continue;
      const at = R.epoch(t.when, t.time, t.timeZone || zone);
      slots.push([at, at + (t.estimate || 30) * 60000]);
    }
    return slots.sort((a, b) => a[0] - b[0]);
  }
  function overlaps(slots, start, duration) {
    return slots.some(([a, b]) => start < b && start + duration * 60000 > a);
  }
  function openings(
    tasks,
    { id, day, duration = 30, zone = R.zone(), reminder = 0, start = 540, end = 1080, weekdays = true },
    now = Date.now(),
  ) {
    if (
      !M.isDate(day) ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      start < 0 ||
      end > 1440 ||
      start + duration > end
    )
      return [];
    const slots = windows(tasks, id),
      found = [];
    for (let i = 0; i < 14 && found.length < 4; i++) {
      const when = M.addDays(day, i);
      if (weekdays && [0, 6].includes(new Date(when).getUTCDay())) continue;
      for (let m = start; m + duration <= end; m += 15) {
        const time = clock(m),
          at = R.epoch(when, time, zone);
        if (at - reminder * 60000 <= now || overlaps(slots, at, duration)) continue;
        found.push({ when, time });
        break;
      }
    }
    return found;
  }

  // The installed model can pick a number, never invent a date or write
  // anything to the editor. Pass a new object with no user-entered text.
  async function recommend(tasks, rules, signal, now = Date.now()) {
    const model = globalThis.LanguageModel;
    if (!model) return null;
    const choices = openings(tasks, rules, now).filter(
      (slot) => !rules.deadline || slot.when <= rules.deadline,
    );
    if (choices.length < 2) return null;
    const options = {
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    };
    signal.throwIfAborted();
    if ((await model.availability(options)) !== 'available') return null;
    signal.throwIfAborted();
    const input = {
      durationMinutes: rules.duration || 30,
      choices: choices.map(({ when, time }, index) => {
        let taskCount = 0,
          plannedMinutes = 0;
        for (const t of tasks) {
          if (t.when !== when || t.id === rules.id || t.deleted || t.completed) continue;
          taskCount++;
          plannedMinutes += t.estimate || 30;
        }
        return {
          choice: index + 1,
          start: time,
          taskCount,
          plannedMinutes,
          daysUntilDeadline: rules.deadline
            ? (Date.parse(rules.deadline) - Date.parse(when)) / 86400000
            : null,
        };
      }),
    };
    const session = await model.create({
      ...options,
      signal,
      initialPrompts: [
        {
          role: 'system',
          content:
            'Pick one opening for a task. Options are chronological. Prefer lighter days, but leave a buffer before the deadline. Break ties with the earliest option. Return only the choice number as a JSON integer.',
        },
      ],
    });
    try {
      signal.throwIfAborted();
      const raw = await session.prompt(JSON.stringify(input), {
        signal,
        responseConstraint: { type: 'integer', minimum: 1, maximum: choices.length },
      });
      signal.throwIfAborted();
      if (typeof raw !== 'string' || !/^[1-4]$/.test(raw.trim())) return null;
      return choices[Number(raw) - 1] || null;
    } finally {
      session.destroy();
    }
  }

  // Ignore low-accuracy readings rather than repeatedly firing at the boundary.
  function crossing(place, { latitude, longitude, accuracy }) {
    const rad = Math.PI / 180;
    const a =
      Math.sin(((latitude - place.lat) * rad) / 2) ** 2 +
      Math.cos(latitude * rad) *
        Math.cos(place.lat * rad) *
        Math.sin(((longitude - place.lng) * rad) / 2) ** 2;
    const distance = 12742000 * Math.asin(Math.min(1, Math.sqrt(a)));
    const inside =
      distance + accuracy <= place.radius
        ? true
        : distance - accuracy >= place.radius
          ? false
          : place.inside;
    const fire =
      place.mode === 'arrive'
        ? inside === true && !place.inside
        : inside === false && place.inside === true;
    return { inside, fire };
  }

  function create(api, reminders, ready) {
    const { modal, h, button, option, checked, notify, report } = api;
    const $ = (sel) => modal.querySelector(sel);
    const btn = (name, text, cls = 'link', extra = '') => button('sc-' + name, text, '', cls, extra);
    const form = () => $('#task-form');
    const find = (id) => api.state()?.tasks.find((t) => t.id === id);
    let editing,
      watch,
      listening,
      ranking,
      snapshot,
      owner,
      local,
      generation = 0,
      notice;
    const storeKey = () => api.scope() + '.places.v1';
    function read() {
      try {
        const saved = JSON.parse(localStorage.getItem(storeKey()));
        if (saved && R.validId(saved.key) && Array.isArray(saved.places) && Array.isArray(saved.alerts))
          return saved;
      } catch {
        /* Treat corrupt device preferences as disabled. */
      }
      return { key: 'd' + M.newId(), places: [], alerts: [] };
    }
    function write(value) {
      if (!owner || owner !== api.scope()) throw new Error('Open the matching planner first.');
      localStorage.setItem(storeKey(), JSON.stringify(value));
      local = value;
    }
    async function source() {
      const key = api.scope();
      if (!key || key !== owner) return '';
      if (key !== 'dayfold.v1' && localStorage.getItem(key + '.push') === 'yes') {
        const endpoint = localStorage.getItem(key + '.endpoint');
        if (endpoint) return R.pushSource(endpoint);
      }
      if (!localStorage.getItem(storeKey())) write(local);
      return local.key;
    }
    function alertMatches(target, task) {
      if (!active(task)) return false;
      return target.kind === 'time'
        ? R.plan({ tasks: [task] })[0]?.at === target.at
        : local?.alerts.some((a) => a.id === target.id && a.kind === target.kind && a.at === target.at);
    }
    async function openNotice(target) {
      const account = owner;
      const expected = target.source.startsWith('p') ? await source() : local?.key;
      if (
        !expected ||
        owner !== account ||
        owner !== api.scope() ||
        target.source !== expected ||
        !alertMatches(target, find(target.id))
      ) {
        notify('This reminder is no longer active in this planner.');
        return;
      }
      if (modal.open) return;
      // A URL or a message can only open an editor. Even a notification button
      // needs a visible user confirmation before changing the planner.
      notice = target;
      api.edit(target.id);
      notice = null;
      const action = target.action || 'snooze';
      $('[data-action="sc-' + action + '"]')?.focus();
    }

    function stopWatch() {
      generation++;
      if (watch != null) navigator.geolocation?.clearWatch(watch);
      watch = null;
    }
    function position({ coords }) {
      const latest = read(),
        places = [],
        alerts = [...latest.alerts];
      let changed = false;
      for (const p of latest.places) {
        if (!active(find(p.id))) continue;
        const { inside, fire } = crossing(p, coords);
        if (fire) alerts.push({ id: p.id, kind: 'place', at: Date.now() });
        else places.push({ ...p, inside });
        if (fire || inside !== p.inside) changed = true;
      }
      if (changed) {
        write({ ...latest, places, alerts });
        if (alerts.length !== latest.alerts.length) refresh(true);
      }
    }
    function monitor(explicit = false) {
      stopWatch();
      if (!local?.places.length || document.hidden || !navigator.geolocation || !ready()) return;
      const session = generation;
      function start() {
        if (session !== generation) return;
        watch = navigator.geolocation.watchPosition(
          (p) => {
            if (session === generation)
              try {
                position(p);
              } catch (e) {
                stopWatch();
                report(e);
              }
          },
          (err) => {
            if (session === generation && err.code === 1) {
              stopWatch();
              notify('Location blocked. Allow location and save the task again.');
            }
          },
          { enableHighAccuracy: true, maximumAge: 15000 },
        );
      }
      if (explicit) start();
      // A previously saved place must never prompt for permission at startup.
      else
        navigator.permissions
          ?.query({ name: 'geolocation' })
          .then((p) => {
            if (p.state === 'granted') start();
          })
          .catch(() => {});
    }
    function refresh(force = false, explicit = false) {
      if (!ready() || !api.state()) return;
      if (!force && snapshot === api.state() && owner === api.scope()) return;
      snapshot = api.state();
      owner = api.scope();
      local = read();
      const open = new Map();
      if (local.places.length || local.alerts.length)
        for (const t of snapshot.tasks) if (active(t)) open.set(t.id, t);
      const places = local.places.filter((p) => open.has(p?.id));
      const alerts = local.alerts.filter(
        (a) =>
          open.has(a?.id) &&
          ['place', 'snooze'].includes(a.kind) &&
          Number.isSafeInteger(a.at) &&
          a.at > Date.now() - 86400000 &&
          (a.kind !== 'snooze' || (a.when === open.get(a.id).when && a.time === open.get(a.id).time)),
      );
      if (places.length !== local.places.length || alerts.length !== local.alerts.length) {
        try {
          write({ ...local, places, alerts });
        } catch {
          local = { ...local, places, alerts };
        }
      }
      monitor(explicit);
      reminders.update(
        snapshot,
        alerts.map((a) => ({ ...a, title: open.get(a.id).title })),
      );
    }
    document.addEventListener('visibilitychange', () => monitor());
    window.addEventListener('pagehide', () => {
      stopWatch();
      stopVoice();
      ranking?.abort();
    });
    window.addEventListener('pageshow', () => refresh(true));
    window.addEventListener('storage', (e) => {
      if (e.key === storeKey()) refresh(true);
    });
    function reset() {
      stopWatch();
      stopVoice();
      ranking?.abort();
      editing = snapshot = owner = local = notice = null;
    }

    function placeFields(t) {
      if (t.completed || t.deleted) return '';
      const place = local?.places.find((p) => p.id === t.id);
      const mode = place?.mode || '';
      const coord = (name, label, min, max, value) =>
        `<label>${label}<input type="number" step="any" name="${name}" min="${min}" max="${max}" value="${h(value ?? '')}"></label>`;
      return `<details class="st-details sc-place">
     <summary>Location reminder${place ? ' · On' : ''}</summary>
     <p class="st-tip">This device only. Dayfold checks your position while this tab is visible and forgets the coordinates after one alert. Save to enable location access.</p>
     <label>Remind me<select name="placeMode">
       ${option('', 'Off', mode)}${option('arrive', 'When I arrive', mode)}${option('leave', 'When I leave', mode)}
     </select></label>
     <fieldset id="sc-coordinates">
       ${btn('locate', 'Use current location')}<span role="status" id="sc-location-status"></span>
       <div class="st-grid">${coord('placeLat', 'Latitude', -90, 90, place?.lat)}${coord('placeLng', 'Longitude', -180, 180, place?.lng)}</div>
       <label>Radius<select name="placeRadius">${[100, 250, 500, 1000, 2000].map((n) => option(String(n), n + ' m', String(place?.radius || 250))).join('')}</select></label>
       <p class="st-tip">Use a place you will visit, or choose Leave to be reminded when you move away. Low accuracy can delay the alert.</p>
     </fieldset></details>`;
    }
    function readPlace(form) {
      const f = form.elements;
      if (!f.placeMode?.value) return null;
      if (!navigator.geolocation)
        throw new Error('Location is unavailable. Use HTTPS and a supported browser.');
      const lat = f.placeLat.valueAsNumber,
        lng = f.placeLng.valueAsNumber;
      if (!Number.isFinite(lat) || !Number.isFinite(lng))
        throw new Error('Enter coordinates or use your current location.');
      return { mode: f.placeMode.value, lat, lng, radius: Number(f.placeRadius.value) };
    }
    function savePlace(task, place) {
      if (!owner || owner !== api.scope()) return;
      const latest = read();
      const old = latest.places.find((p) => p.id === task.id);
      if (!place && !old) return;
      // Don't rearm a place that just fired while this editor was open.
      if (
        !old &&
        place &&
        editing?.place &&
        Object.keys(place).every((k) => place[k] === editing.place[k])
      )
        return;
      const places = latest.places.filter((p) => p.id !== task.id);
      if (place && active(task)) {
        const same = old && Object.keys(place).every((k) => place[k] === old[k]);
        places.push({ id: task.id, ...place, inside: same ? old.inside : null });
      }
      try {
        write({ ...latest, places });
        refresh(true, !!place);
      } catch {
        notify('Task saved. Could not store the location reminder.');
      }
    }
    function locate() {
      const f = form().elements,
        status = $('#sc-location-status');
      if (!navigator.geolocation) throw new Error('Location is unavailable.');
      status.textContent = 'Locating…';
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (!status.isConnected || !f.placeMode.value) return;
          f.placeLat.value = coords.latitude.toFixed(5);
          f.placeLng.value = coords.longitude.toFixed(5);
          status.textContent = 'Accurate to about ' + Math.ceil(coords.accuracy) + ' m';
        },
        () => {
          status.textContent = 'Location unavailable. Enter coordinates or check permissions.';
        },
        { enableHighAccuracy: true, timeout: 15000 },
      );
    }

    function fields(task) {
      const c = task.cycle || {};
      editing = { task, place: local?.places.find((p) => p.id === task.id), notice };
      return (
        (notice
          ? `<div class="sc-actionbar" role="group" aria-label="Reminder actions">
     ${btn('snooze', 'Snooze 10 min', 'secondary')}${btn('complete', 'Complete', 'secondary')}${btn('reschedule', 'Reschedule', 'secondary')}
     <small>Snoozes work on this device while Dayfold is open.</small></div>`
          : '') +
        `<p id="sc-conflict" role="status" hidden></p>
     <section id="sc-cycle" class="sc-box" hidden>
       <div class="st-grid"><label>Every <span id="sc-unit"></span><input type="number" min="1" max="99" name="recurEvery" value="${c.every || 1}" required></label>
       <label>Repeat through<input type="date" min="0001-01-01" max="9999-12-31" name="recurUntil" value="${c.until || ''}"></label></div>
       <fieldset id="sc-days"><legend>On these days · optional</legend>
       <div>${names.map((n, i) => `<label><input type="checkbox" name="recurDay" value="${(i + 1) % 7}"${checked(c.days?.includes((i + 1) % 7))}><span>${n}</span></label>`).join('')}</div></fieldset>
       <label class="sc-inline"><input type="checkbox" name="recurAfter"${checked(c.after)}>Count from completion instead of the scheduled date</label>
       <p id="sc-preview" class="st-tip" aria-live="polite"></p>
     </section>
     <details class="st-details sc-slots"><summary>Find a free time</summary>
       <div class="st-grid"><label>Start of day<input type="time" name="scStart" value="09:00"></label><label>End of day<input type="time" name="scEnd" value="18:00"></label></div>
       <label class="sc-inline"><input type="checkbox" name="scWeekdays" checked>Weekdays only</label>
       ${btn('find', 'Find available times', 'secondary')}<div id="sc-openings" aria-live="polite"></div></details>` +
        placeFields(task)
      );
    }
    function chosenDay(f) {
      return f.when.value === 'today'
        ? api.date()
        : f.when.value === 'tomorrow'
          ? M.addDays(api.date(), 1)
          : f.when.value === 'date'
            ? f.day.value
            : '';
    }
    function rule(form, when) {
      const f = form.elements;
      if (!M.isDate(when) || f.repeat.value === 'none') return null;
      if (editing.task.nextId) return editing.task.cycle;
      const every = f.recurEvery.valueAsNumber,
        until = f.recurUntil.value;
      if (until && until < when && until !== editing.task.cycle?.until)
        throw new Error('Repeat through must be on or after the first date.');
      const days = f.repeat.value === 'weekly' ? new FormData(form).getAll('recurDay').map(Number) : [];
      return { every, days, until, after: !days.length && f.recurAfter.checked };
    }
    function applyCycle(task) {
      const f = form().elements,
        c = task.cycle || {};
      f.recurEvery.value = c.every || 1;
      f.recurUntil.value = c.until || '';
      f.recurAfter.checked = !!c.after;
      for (const el of modal.querySelectorAll('[name=recurDay]'))
        el.checked = !!c.days?.includes(Number(el.value));
    }
    function preview() {
      if (!form() || !editing) return;
      const f = form().elements,
        repeat = f.repeat.value,
        when = chosenDay(f),
        t = editing.task;
      const show = !f.repeat.disabled && repeat !== 'none';
      const panel = $('#sc-cycle');
      panel.hidden = !show;
      for (const el of panel.querySelectorAll('input')) el.disabled = !show;
      if (f.placeMode) {
        const box = $('#sc-coordinates');
        box.hidden = box.disabled = !f.placeMode.value;
      }
      if (show) {
        $('#sc-unit').textContent = DayLanguage.t(
          {
            daily: 'days',
            weekdays: 'weekdays',
            weekly: 'weeks',
            monthly: 'months',
            yearly: 'years',
          }[repeat],
        );
        const days = $('#sc-days');
        days.hidden = days.disabled = repeat !== 'weekly';
        f.recurAfter.disabled = repeat === 'weekly' && !!days.querySelector(':checked');
        f.recurAfter.parentElement.hidden = f.recurAfter.disabled;
        const output = $('#sc-preview');
        try {
          const item = M.task({
            when,
            repeat,
            cycle: rule(form(), when),
            monthDay: when === t.when ? t.monthDay : 0,
          });
          const next = M.nextDate(item, api.date());
          output.textContent = next
            ? DayLanguage.t(
                item.cycle?.after ? 'If completed today, next on {date}' : 'Next occurrence · {date}',
                { date: dateLabel(next) + ' ' + next.slice(0, 4) },
              )
            : DayLanguage.t('Last occurrence');
        } catch (e) {
          output.textContent = e.message;
        }
      }
      const conflict = $('#sc-conflict');
      conflict.hidden = true;
      if (M.isDate(when) && f.time.value) {
        const at = R.epoch(when, f.time.value, t.timeZone || R.zone());
        const clash = overlaps(windows(api.state().tasks, t.id), at, f.estimate.valueAsNumber || 30);
        const past = f.reminder.value !== '' && at - Number(f.reminder.value) * 60000 < Date.now();
        conflict.hidden = !clash && !past;
        conflict.textContent = [
          clash ? DayLanguage.t('Overlaps another task.') : '',
          past ? DayLanguage.t('This reminder time has passed.') : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      ranking?.abort();
      $('#sc-openings').replaceChildren();
    }
    function slotRules() {
      const f = form().elements,
        task = editing.task;
      const start = minutes(f.scStart.value),
        end = minutes(f.scEnd.value);
      if (!f.scStart.value || !f.scEnd.value || end <= start)
        throw new Error('Choose a working day that ends after it starts.');
      const duration = f.estimate.valueAsNumber || 30;
      const day = chosenDay(f) > api.date() ? chosenDay(f) : api.date();
      return {
        id: task.id,
        day,
        duration,
        deadline: f.deadline.value,
        start,
        end,
        weekdays: f.scWeekdays.checked,
        reminder: Number(f.reminder.value),
        zone: task.timeZone || R.zone(),
      };
    }
    function suggestTimes() {
      ranking?.abort();
      const rules = slotRules();
      const found = openings(api.state().tasks, rules);
      const canChoose =
        found.filter((slot) => !rules.deadline || slot.when <= rules.deadline).length > 1;
      const list = $('#sc-openings');
      list.innerHTML = found.length
        ? `<p class="st-tip">First ${rules.duration}-minute opening each day · ${h(rules.zone)}</p>` +
          found
            .map(({ when, time }) =>
              btn(
                'slot',
                dateLabel(when) + ' · ' + time,
                'secondary',
                `data-day="${when}" data-time="${time}"`,
              ),
            )
            .join('') +
          (canChoose && globalThis.LanguageModel
            ? `<div class="sc-rank">
                 ${btn('rank', 'Suggest a time with AI', 'link', 'aria-describedby="sc-model-info"')}
                 <p class="st-tip" id="sc-model-info">Uses an installed browser model with times, workload and days to deadline. No task text or uploads.</p>
                 <p role="status" id="sc-model-status"></p>
               </div>`
            : '')
        : '<p class="st-tip">No opening in the next 14 days. Try a wider time range or a shorter estimate.</p>';
    }
    function available(day, time) {
      return openings(api.state().tasks, slotRules()).some((s) => s.when === day && s.time === time);
    }
    async function rankTimes(el) {
      ranking?.abort();
      const request = (ranking = new AbortController());
      const timeout = setTimeout(() => request.abort(), 30000);
      const status = $('#sc-model-status');
      const buttons = Array.from(modal.querySelectorAll('[data-action="sc-slot"]'));
      for (const slot of buttons) {
        slot.removeAttribute('aria-describedby');
        slot.classList.remove('sc-recommended');
      }
      el.disabled = true;
      status.textContent = 'Checking the on-device model…';
      try {
        const answer = await recommend(api.state().tasks, slotRules(), request.signal);
        if (request !== ranking || !el.isConnected || !modal.open) return;
        const slot = buttons.find(
          (b) => b.dataset.day === answer?.when && b.dataset.time === answer?.time,
        );
        if (!slot) {
          status.textContent = 'No on-device suggestion. Choose any available time above.';
          return;
        }
        if (!available(answer.when, answer.time)) return suggestTimes();
        slot.classList.add('sc-recommended');
        slot.setAttribute('aria-describedby', 'sc-model-status');
        status.textContent =
          'AI suggestion · ' + slot.textContent + '. Select a time to review it before saving.';
      } catch {
        status.textContent = 'The on-device model is unavailable. Choose any available time above.';
      } finally {
        clearTimeout(timeout);
        el.disabled = false;
        if (ranking === request) ranking = null;
      }
    }
    function setDate(day, time) {
      const f = form().elements;
      f.when.value =
        day === api.date() ? 'today' : day === M.addDays(api.date(), 1) ? 'tomorrow' : 'date';
      f.day.value = day;
      if (time) {
        f.time.value = time;
        f.evening.checked = minutes(time) >= 1080;
        if (!f.estimate.value) f.estimate.value = '30';
      }
      f.when.dispatchEvent(new Event('change', { bubbles: true }));
      f.time.focus();
    }
    function voice() {
      const speech = window.SpeechRecognition || window.webkitSpeechRecognition;
      return `<details class="sc-voice"><summary>Voice capture</summary><p class="st-tip" id="sc-privacy">${
        speech
          ? 'Your browser may send audio to its speech service. Review the text before adding the task.'
          : 'Speech recognition is unavailable here. You can use keyboard dictation in the task field.'
      }</p>
       ${speech ? btn('listen', 'Start dictation', 'secondary', 'aria-describedby="sc-privacy"') : ''}
       <span role="status" id="sc-voice-status"></span></details>`;
    }
    function stopVoice() {
      const old = listening;
      listening = null;
      old?.abort();
    }
    function dictate(el) {
      const status = $('#sc-voice-status');
      if (listening) {
        stopVoice();
        el.textContent = 'Start dictation';
        status.textContent = 'Stopped';
        return;
      }
      const speech = new (window.SpeechRecognition || window.webkitSpeechRecognition)();
      const input = $('[name=line]');
      speech.lang = navigator.language || 'en-US';
      speech.continuous = false;
      speech.interimResults = false;
      function finish(text) {
        if (listening !== speech) return;
        listening = null;
        status.textContent = text;
        el.textContent = 'Start dictation';
      }
      speech.onresult = (e) => {
        if (listening !== speech || !input.isConnected) return;
        const value = [input.value.trim(), e.results[e.resultIndex || 0][0].transcript.trim()]
          .filter(Boolean)
          .join(' ');
        if (value.length > input.maxLength) return finish('Too long. Try a shorter phrase.');
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        finish('Check the text before saving.');
        input.focus();
      };
      speech.onerror = (e) =>
        finish(
          e.error === 'not-allowed'
            ? 'Microphone blocked. Check browser permissions.'
            : 'Could not recognize speech. Try again or type.',
        );
      speech.onend = () => finish('No speech detected. Try again.');
      listening = speech;
      try {
        speech.start();
        status.textContent = 'Listening…';
        el.textContent = 'Stop';
      } catch {
        finish('Dictation unavailable. Try typing instead.');
      }
    }
    function devices() {
      const places = local?.places || [];
      api.openDialog(
        'sc-devices',
        'Location reminders',
        `<p class="st-tip">Locations are saved only in this browser. Keep this tab visible for alerts. Set a place in a task’s editor.</p>${
          places
            .map((p) =>
              btn(
                'edit',
                h(find(p.id)?.title || 'Task') + ' · ' + (p.mode === 'leave' ? 'Leave' : 'Arrive'),
                'menu-item',
                'data-id="' + h(p.id) + '"',
              ),
            )
            .join('') || '<p>No saved locations.</p>'
        }
       ${places.length ? btn('forget', 'Forget all locations', 'secondary danger') : ''}`,
      );
    }
    async function action(el) {
      const { action: a, id, day, time } = el.dataset;
      switch (a) {
        case 'sc-devices':
          return devices();
        case 'sc-edit':
          api.closeDialog();
          return api.edit(id);
        case 'sc-forget':
          if (confirm('Remove all location reminders from this planner on this device?')) {
            write({ ...read(), places: [] });
            refresh(true);
            api.closeDialog();
            notify('Location reminders removed');
          }
          return;
        case 'sc-listen':
          return dictate(el);
        case 'sc-find':
          return suggestTimes();
        case 'sc-rank':
          return rankTimes(el);
        case 'sc-slot':
          if (!available(day, time)) {
            suggestTimes();
            return notify('That time is no longer available. Review the updated openings.');
          }
          return setDate(day, time);
        case 'sc-locate':
          return locate();
      }
      if (!editing?.notice || !form()) return;
      const { task, notice: target } = editing;
      if (!alertMatches(target, find(task.id))) throw new Error('This reminder has changed.');
      if (a === 'sc-reschedule') {
        setDate(M.addDays(api.date(), 1));
        return;
      }
      const account = owner;
      if (!api.closeDialog() || account !== api.scope()) return;
      if (a === 'sc-complete') {
        await api.update((s) => {
          if (account !== api.scope() || !alertMatches(target, find(task.id)))
            throw new Error('This reminder has changed.');
          return M.toggle(s, task.id, M.today());
        }, 'Task completed');
      }
      if (a === 'sc-snooze') {
        const latest = read(),
          alerts = latest.alerts.filter((event) => event.id !== task.id);
        alerts.push({
          id: task.id,
          kind: 'snooze',
          at: Date.now() + 600000,
          when: task.when,
          time: task.time,
        });
        write({ ...latest, alerts });
        refresh(true);
        notify('Snoozed for 10 minutes · Keep Dayfold open');
      }
    }
    modal.addEventListener('close', () => {
      stopVoice();
      ranking?.abort();
      if (!form()) editing = null;
    });
    modal.addEventListener('change', (e) => {
      if (
        e.target.form === form() &&
        /^(repeat|recur|day|deadline|estimate|placeMode|sc)/.test(e.target.name)
      )
        preview();
    });
    return {
      fields,
      preview,
      rule,
      applyCycle,
      readPlace,
      savePlace,
      source,
      voice,
      action,
      openNotice,
      refresh,
      reset,
    };
  }
  const api = { create, openings, recommend, crossing, overlaps };
  globalThis.DayScheduling = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
