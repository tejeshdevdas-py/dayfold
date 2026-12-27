'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalize, eventBody, listEvents, request } = require('../connections.js');
const session = (kind) => ({
  kind,
  token: 'fixture',
  signal: new AbortController().signal,
  until: Date.now() + 60000,
});

for (const kind of ['google', 'outlook']) {
  const google = kind === 'google';
  const base = google
    ? { id: 'meeting', etag: '"v1"', organizer: { self: true } }
    : { id: 'meeting', isOrganizer: true, type: 'singleInstance', '@odata.etag': 'W/"v1"' };
  test(kind + ' round-trips timed and all-day events without disclosing private fields', () => {
    for (const time of ['14:20', '']) {
      const task = {
        title: 'Review',
        when: '2028-02-29',
        time,
        estimate: 40,
        notes: 'private',
        files: ['private'],
      };
      const body = eventBody(kind, task, 'aaa123');
      assert.equal(JSON.stringify(body).includes('private'), false);
      assert.equal(body[google ? 'id' : 'transactionId'], 'aaa123');
      const result = normalize(kind, { ...body, ...base });
      assert.equal(result.title, 'Review');
      assert.equal(result.when, task.when);
      assert.equal(result.time, time);
      assert.equal(result.estimate, time ? 40 : 0);
      assert.equal(result.writable, true);
      assert.equal(normalize(kind, { ...body, ...base, attendees: [{}] }).writable, false);
      assert.equal(
        normalize(kind, { ...body, ...base, type: 'occurrence', recurringEventId: 'r' }).writable,
        false,
      );
      assert.equal(normalize(kind, { ...body, ...base, status: 'cancelled', isCancelled: true }), null);
      assert.equal(normalize(kind, { ...body, ...base, id: '../bad' }), null);
    }
  });
  test(kind + ' updates use ETags, fixed hosts and browser-only session tokens', async (t) => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      calls.push({ url, options });
      return new Response('', { status: 412 });
    });
    const s = session(kind);
    await assert.rejects(request(s, '/events/task', 'PATCH', { title: 'edit' }, '"1"'), /changed/);
    const [{ url, options }] = calls;
    assert.equal(new URL(url).hostname, google ? 'www.googleapis.com' : 'graph.microsoft.com');
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    assert.equal(options.headers['If-Match'], '"1"');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    await assert.rejects(request(s, 'https://attacker.example'));
    await assert.rejects(request(s, '/events/../../../elsewhere'));
    s.until = 0;
    await assert.rejects(request(s), /expired/);
    assert.equal(calls.length, 1);
  });
}

test('pagination does not forward credentials to a provider-supplied host', async (t) => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    count++;
    return Response.json({ value: [], '@odata.nextLink': 'https://example.test/next' });
  });
  await assert.rejects(listEvents(session('outlook'), '2028-01-01'), /unexpected/);
  assert.equal(count, 1);
});
