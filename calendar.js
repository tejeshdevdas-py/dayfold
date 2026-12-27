// A one-time calendar export. It does not subscribe the calendar to updates.
(() => {
  'use strict';

  const reminders = globalThis.DayReminders || require('./reminders.js');
  const crlf = '\r\n';

  function upcoming(state, now) {
    const leads = new Map(state.tasks.map((task) => [task.id, task.reminder]));
    const events = [];
    for (const { id, title, at } of reminders.plan(state)) {
      if (at < now || !reminders.validId(id)) continue;
      const minutes = leads.get(id);
      if (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 1440) continue;
      const start = at + minutes * 60_000;
      // Calendar DATE-TIME values use exactly four year digits.
      if (start < Date.parse('0001-01-01') || start >= Date.parse('+010000-01-01')) continue;
      events.push({ id, title, minutes, start });
    }
    return events;
  }

  function utc(ms) {
    return new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  }

  function text(title) {
    // User input can only occupy a TEXT value. Escape existing backslashes
    // before encoding line breaks, including CR-only and Unicode separators.
    const clean = String(title ?? '')
      .replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/gu, ' ')
      .trim();
    return (clean || 'Dayfold task').replace(/[\\;,]/g, '\\$&').replace(/\r\n?|[\n\u2028\u2029]/g, '\\n');
  }

  // RFC 5545 counts UTF-8 octets, including the continuation space. Iterate
  // code points instead of UTF-16 units so a fold never splits a character.
  function fold(line) {
    let output = '';
    let bytes = 0;
    for (const ch of line) {
      const code = ch.codePointAt(0);
      const width = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
      if (bytes + width > 75) {
        output += crlf + ' ';
        bytes = 1;
      }
      output += ch;
      bytes += width;
    }
    return output;
  }

  function trigger(minutes) {
    if (minutes === 0) return 'PT0S';
    if (minutes === 1440) return '-P1D';
    if (minutes % 60 === 0) return '-PT' + minutes / 60 + 'H';
    return '-PT' + minutes + 'M';
  }

  function ics(state, now = Date.now()) {
    const events = upcoming(state, now);
    if (!events.length) return '';
    const stamp = utc(now);
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Dayfold//Task reminders//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:Dayfold reminders',
    ];
    for (const event of events) {
      const summary = text(event.title);
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + event.id + '@dayfold.local',
        'DTSTAMP:' + stamp,
        'DTSTART:' + utc(event.start),
        'SUMMARY:' + summary,
        'CLASS:PRIVATE',
        'TRANSP:TRANSPARENT',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'TRIGGER:' + trigger(event.minutes),
        'DESCRIPTION:' + summary,
        'END:VALARM',
        'END:VEVENT',
      );
    }
    lines.push('END:VCALENDAR');
    return lines.map(fold).join(crlf) + crlf;
  }

  // Export active calendar entries separately from the alert-only snapshot.
  // Keep the same UID for a task in both exports. Exclude notes and files.
  function schedule(state, now = Date.now()) {
    const zone = reminders.zone();
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Dayfold//Schedule//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:Dayfold',
    ];
    const stamp = utc(now);
    for (const t of state.tasks) {
      if (
        t.sample ||
        t.deleted ||
        t.completed ||
        !/^\d{4}-\d{2}-\d{2}$/.test(t.when) ||
        !reminders.validId(t.id)
      )
        continue;
      const summary = text(t.title);
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + t.id + '@dayfold.local',
        'DTSTAMP:' + stamp,
        'SUMMARY:' + summary,
        'CLASS:PRIVATE',
      );
      if (t.time) {
        const start = reminders.epoch(t.when, t.time, t.timeZone || zone);
        const end = start + (t.estimate || 30) * 60000;
        if (start < Date.parse('0001-01-01') || end >= Date.parse('+010000-01-01'))
          throw new RangeError('This date is outside the calendar export range.');
        lines.push('DTSTART:' + utc(start), 'DTEND:' + utc(end));
        if (t.reminder != null)
          lines.push(
            'BEGIN:VALARM',
            'ACTION:DISPLAY',
            'TRIGGER:' + trigger(t.reminder),
            'DESCRIPTION:' + summary,
            'END:VALARM',
          );
      } else lines.push('DTSTART;VALUE=DATE:' + t.when.replaceAll('-', ''), 'TRANSP:TRANSPARENT');
      lines.push('END:VEVENT');
    }
    if (lines.length === 5) return '';
    lines.push('END:VCALENDAR');
    return lines.map(fold).join(crlf) + crlf;
  }
  const api = Object.freeze({
    ics,
    schedule,
    count: (state, now = Date.now()) => upcoming(state, now).length,
  });
  globalThis.DayCalendar = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
