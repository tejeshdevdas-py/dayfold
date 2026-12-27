'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs, parseTarget, deploy, freshVault, publicKey, jsonRows } = require('../tools/provision.cjs');
const ref = 'abcdefghijklmnopqrst',
  site = 'https://example.test/dayfold/';
const target = parseTarget(ref, site);
const key = 'sb_publishable_' + 'x'.repeat(36);

function fixture() {
  const db = { planner: false, grants: false, other_tables: false, has_users: false, vault_count: 0 };
  const calls = [],
    writes = [],
    secrets = [];
  const opts = {
    db,
    calls,
    writes,
    secrets,
    worker: 200,
    denied: 401,
    subject: 'mailto:test@example.test',
    wait: async () => {},
    write: (content) => writes.push(content),
    requestFn: async (url, request) => {
      assert.equal(new URL(url).origin, target.url);
      assert.equal(request.headers.apikey, key);
      return url.endsWith('/settings')
        ? Response.json({ external: { email: true }, mailer_autoconfirm: false })
        : new Response(null, { status: opts.denied });
    },
    run(args, dir, env) {
      assert.ok(args.includes(target.remote));
      const cmd = args.slice(0, 2).join(' ');
      calls.push(cmd);
      const file = args[args.indexOf('--file') + 1];
      if (cmd === 'projects api-keys') return JSON.stringify([{ name: 'default', api_key: key }]);
      if (cmd === 'db query') {
        if (file.endsWith('inspect.sql')) return JSON.stringify({ rows: [db] });
        if (file.endsWith('schedule.sql')) return '';
        if (file.endsWith('check-delivery.sql')) return '[{"request_id":123}]';
        assert.match(fs.readFileSync(file, 'utf8'), /id = 123;/);
        return JSON.stringify([
          { status_code: opts.worker, scheduled: true, failed: false, timed_out: false },
        ]);
      }
      if (cmd === 'functions deploy') {
        assert.equal(args[2], 'dayfold-reminders');
        assert.ok(args.includes('--use-api'));
        return '';
      }
      if (cmd === 'db push' && !args.includes('--dry-run')) {
        db.planner = db.grants = true;
        if (env) {
          secrets.push(env);
          db.vault_count = 5;
          db.endpoint = env.DAYFOLD_PROJECT_URL;
          db.public_key = env.DAYFOLD_VAPID_PUBLIC;
          const conf = fs.readFileSync(path.join(dir, 'supabase/config.jsonc'), 'utf8');
          for (const [name, value] of Object.entries(env)) {
            assert.equal(conf.includes(value), false);
            assert.equal(conf.includes('env(' + name + ')'), true);
            assert.ok(!args.join(' ').includes(value));
          }
        }
        return '';
      }
      if (cmd.startsWith('config ')) {
        const { auth } = JSON.parse(fs.readFileSync(path.join(dir, 'supabase/config.jsonc'), 'utf8'));
        assert.equal(auth.email.enable_signup, true);
        assert.equal(auth.email.enable_confirmations, true);
        assert.equal(auth.site_url, site);
        assert.deepEqual(auth.additional_redirect_urls, [site, site + 'index.html']);
        if (opts.emailCodes) {
          assert.deepEqual(Object.keys(auth.email.template), ['magic_link', 'confirmation']);
          for (const template of Object.values(auth.email.template)) {
            assert.equal(template.subject, 'Your Dayfold sign-in code');
            assert.match(fs.readFileSync(path.join(dir, template.content_path), 'utf8'), /{{ \.Token }}/);
          }
        } else {
          assert.equal(Object.hasOwn(auth.email, 'template'), false);
          assert.equal(fs.existsSync(path.join(dir, 'supabase/templates')), false);
        }
      }
      return '';
    },
  };
  return opts;
}
test('default preflight leaves email templates alone and never runs a hosted write or generates keys', async () => {
  const f = fixture();
  await deploy(target, false, f);
  assert.deepEqual(f.calls, ['db query', 'projects api-keys', 'db push', 'config diff']);
  assert.deepEqual(f.secrets, []);
  assert.deepEqual(f.writes, []);
});
test('email codes require an explicit flag and stage both templates for preview and apply', async () => {
  assert.deepEqual(parseArgs([ref, site]), { target, apply: false, emailCodes: false });
  assert.deepEqual(parseArgs([ref, site, '--apply']), { target, apply: true, emailCodes: false });
  assert.throws(() => parseArgs([ref, site, '--email-code', '--apply']), /Usage/);
  assert.throws(() => parseArgs([ref, site, '--apply', '--apply']), /Usage/);
  for (const apply of [false, true]) {
    const args = parseArgs([ref, site, '--email-codes', ...(apply ? ['--apply'] : [])]);
    assert.deepEqual(args, { target, apply, emailCodes: true });
    const f = fixture();
    f.emailCodes = args.emailCodes;
    await deploy(args.target, args.apply, f);
    assert.ok(f.calls.includes('config diff'));
    assert.equal(f.calls.includes('config push'), apply);
    assert.equal(f.writes.length, Number(apply));
  }
});
test('the Vault accepts a support URL or mailto address matching the worker contact policy', () => {
  for (const subject of ['https://example.test/support', 'mailto:team@example.test'])
    assert.equal(freshVault(target.url, subject).DAYFOLD_VAPID_SUBJECT, subject);
  for (const subject of [
    undefined,
    'mailto:team',
    'http://example.test/',
    'https://localhost/',
    'https://user:pass@example.test/',
    'https://example.test:8080/',
    'https://example.test/?q=1',
    'https://example.test/#support',
    'https://example.test/no spaces',
  ])
    assert.throws(() => freshVault(target.url, subject), /DAYFOLD_VAPID_SUBJECT/);
});
test('dedicated project setup preserves VAPID keys on rerun and only emits public settings', async () => {
  const f = fixture();
  await deploy(target, true, f);
  await deploy(target, true, f);
  assert.equal(f.secrets.length, 1);
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[0], f.writes[1]);
  const [values] = f.secrets;
  assert.match(values.DAYFOLD_CRON_SECRET, /^[a-f0-9]{64}$/);
  assert.match(values.DAYFOLD_VAPID_PRIVATE, /^[\w-]{43}$/);
  assert.match(values.DAYFOLD_VAPID_PUBLIC, /^B[\w-]{86}$/);
  for (const name of ['DAYFOLD_VAPID_PRIVATE', 'DAYFOLD_VAPID_SUBJECT', 'DAYFOLD_CRON_SECRET'])
    assert.ok(!f.writes[0].includes(values[name]));
  assert.ok(f.writes[0].includes(values.DAYFOLD_VAPID_PUBLIC));
  assert.ok(f.writes[0].includes(key));
});
test('partial Vault, unrelated data or an invalid health response never replace the public config', async () => {
  for (const fields of [{ vault_count: 1 }, { has_users: true }, { other_tables: true }]) {
    const f = fixture();
    Object.assign(f.db, fields);
    await assert.rejects(deploy(target, true, f));
    assert.deepEqual(f.calls, ['db query']);
    assert.equal(f.writes.length, 0);
  }
  for (const state of [{ worker: 503 }, { denied: 200 }]) {
    const f = Object.assign(fixture(), state);
    await assert.rejects(deploy(target, true, f));
    assert.equal(f.writes.length, 0);
  }
});
test('deployment rejects unsafe targets, secret API keys and unparseable key output', () => {
  for (const url of [
    'http://example.test/',
    'https://user@example.test/',
    'https://example.test/?x=1',
    'https://example.test/*/',
  ])
    assert.throws(() => parseTarget(ref, url));
  assert.throws(() => parseTarget('ref --debug', site));
  assert.throws(() => publicKey([{ api_key: 'sb_secret_' + 'fake' }]));
  assert.throws(
    () => jsonRows('sensitive output'),
    (e) => !e.message.includes('sensitive output'),
  );
});
