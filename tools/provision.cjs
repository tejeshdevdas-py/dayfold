'use strict';
// Hosted deployment for a dedicated Supabase project. All credentials stay
// with the CLI or Vault. No CLI stdout, secret arguments or .env files.
const { spawnSync } = require('node:child_process');
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { config } = require('../cloud.js');
const root = path.join(__dirname, '..');
const backend = path.join(root, 'supabase');
const names = ['project_url', 'cron_secret', 'vapid_public', 'vapid_private', 'vapid_subject'];
const cliVersion = '3.8.0';

function parseTarget(ref, site) {
  if (!/^[a-z]{20}$/.test(ref || '')) throw new Error('Provide the 20-letter Supabase project reference.');
  const url = new URL(site);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href !== site ||
    !url.pathname.endsWith('/') ||
    /["*?\\]/.test(site)
  )
    throw new Error('Use an exact HTTPS deployment URL ending in a slash.');
  return { ref, url: 'https://' + ref + '.supabase.co', site, remote: '--remote=' + ref };
}
function parseArgs([ref, site, ...flags]) {
  if (
    !ref ||
    !site ||
    flags.some((flag) => !['--apply', '--email-codes'].includes(flag)) ||
    new Set(flags).size !== flags.length
  )
    throw new Error(
      'Usage: npm run deploy:cloud -- PROJECT_REF https://your.site/dayfold/ [--email-codes] [--apply]',
    );
  return {
    target: parseTarget(ref, site),
    apply: flags.includes('--apply'),
    emailCodes: flags.includes('--email-codes'),
  };
}
// Match the contact policy enforced by the reminder worker.
function validContact(value) {
  if (/^mailto:[^\s@]+@[^\s@]+$/.test(value)) return true;
  if (!/^https:\/\/[^\s@?#]+$/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.hostname.includes('.') && !url.port && !url.username && !url.password;
}
function freshVault(url, subject) {
  if (!validContact(subject))
    throw new Error('Set DAYFOLD_VAPID_SUBJECT to a monitored mailto: address or HTTPS support URL.');
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const point = pair.privateKey.export({ format: 'jwk' });
  const bytes = Buffer.concat([
    Buffer.of(4),
    Buffer.from(point.x, 'base64url'),
    Buffer.from(point.y, 'base64url'),
  ]);
  return {
    DAYFOLD_PROJECT_URL: url,
    DAYFOLD_CRON_SECRET: randomBytes(32).toString('hex'),
    DAYFOLD_VAPID_PUBLIC: bytes.toString('base64url'),
    DAYFOLD_VAPID_PRIVATE: point.d,
    DAYFOLD_VAPID_SUBJECT: subject,
  };
}
function validateProject(info, target) {
  if (
    !info ||
    typeof info.planner !== 'boolean' ||
    typeof info.has_users !== 'boolean' ||
    typeof info.other_tables !== 'boolean'
  )
    throw new Error('Unexpected database inspection result.');
  if (!info.planner && (info.other_tables || info.has_users || info.grants))
    throw new Error('Use a dedicated empty project. Existing unrelated records were detected.');
  if (Number(info.vault_count) === 0 && !info.endpoint && !info.public_key) return false;
  if (
    Number(info.vault_count) !== names.length ||
    info.endpoint !== target.url ||
    !/^B[\w-]{86}$/.test(info.public_key || '')
  )
    throw new Error('Incomplete or mismatched Vault configuration. Existing keys were preserved.');
  return true;
}
function jsonRows(raw) {
  let v;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new Error('Invalid Supabase JSON response. Private output suppressed.');
  }
  if (Array.isArray(v)) return v;
  if (Array.isArray(v.rows)) return v.rows;
  if (Array.isArray(v.data)) return v.data;
  throw new Error('Unexpected Supabase CLI output. Check your CLI version.');
}
function publicKey(keys) {
  const all = keys.filter((k) => /^sb_publishable_[a-zA-Z0-9_-]{16,160}$/.test(k.api_key || k.key || ''));
  const k = all.find((k) => k.name === 'default') || (all.length === 1 ? all[0] : null);
  if (!k) throw new Error('Create a default publishable key in Supabase API Keys.');
  return k.api_key || k.key;
}
function settings(site, { vault = false, emailCodes = false } = {}) {
  const auth = {
    site_url: site,
    additional_redirect_urls: [site, site + 'index.html'],
    enable_signup: true,
    enable_anonymous_sign_ins: false,
    email: { enable_signup: true, enable_confirmations: true },
  };
  // Free projects using built-in mail can reject any template update.
  if (emailCodes) {
    const template = {
      subject: 'Your Dayfold sign-in code',
      content_path: './supabase/templates/sign-in.html',
    };
    auth.email.template = { magic_link: template, confirmation: template };
  }
  return JSON.stringify(
    vault
      ? {
          project_id: 'dayfold',
          db: {
            vault: Object.fromEntries(
              names.map((name) => ['dayfold_' + name, 'env(DAYFOLD_' + name.toUpperCase() + ')']),
            ),
          },
        }
      : { project_id: 'dayfold', auth },
    null,
    2,
  );
}
function command(args, cwd = root, extra = {}) {
  const bin = process.env.SUPABASE_BIN;
  const npm = process.env.npm_execpath;
  if (!bin && !npm)
    throw new Error('Use npm run deploy:cloud or set SUPABASE_BIN to the Supabase executable.');
  const tool = bin || process.execPath;
  const call = bin
    ? args
    : [npm, 'exec', '--yes', '--package=supabase@' + cliVersion, '--', 'supabase', ...args];
  const env = { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' };
  for (const name of names) delete env['DAYFOLD_' + name.toUpperCase()];
  const result = spawnSync(tool, call, {
    cwd,
    env: { ...env, ...extra },
    encoding: 'utf8',
    timeout: 180000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.status !== 0) {
    if (/Access token not provided|supabase login|not logged in/i.test(result.stderr))
      throw new Error(
        'Sign in with npx --yes supabase@' + cliVersion + ' login in your terminal, then retry.',
      );
    throw new Error(
      'Supabase ' +
        args.slice(0, 2).join(' ') +
        ' failed. Check project access, connection and CLI version. Private output suppressed.',
    );
  }
  return result.stdout.trim();
}
function renderConfig(target, key, vapidKey) {
  const safe = config({ url: target.url, publishableKey: key, vapidKey, google: false });
  if (!safe.vapidKey) throw new Error('Missing public Web Push key.');
  return (
    '// Public client settings only. Private credentials belong in Supabase Vault.\n' +
    'globalThis.DayfoldConfig = Object.freeze(' +
    JSON.stringify({ ...safe, realtime: true }, null, 2) +
    ');\n'
  );
}
function publish(body) {
  const file = path.join(root, 'config.js');
  const worker = path.join(root, 'sw.js');
  const script = fs.readFileSync(worker, 'utf8');
  const cacheTag = require('node:crypto').createHash('sha256').update(body).digest('hex').slice(0, 12);
  if (!/const VERSION = '[^']+';/.test(script))
    throw new Error('Could not update the service worker cache version.');
  const next = script.replace(
    /const VERSION = '[^']+';/,
    "const VERSION = '" + require('../package.json').version + '-' + cacheTag + "';",
  );
  if (body !== fs.readFileSync(file, 'utf8')) fs.writeFileSync(file, body);
  if (next !== script) fs.writeFileSync(worker, next);
}
async function deploy(
  target,
  apply,
  {
    run = command,
    requestFn = fetch,
    wait = delay,
    write = publish,
    subject = process.env.DAYFOLD_VAPID_SUBJECT,
    emailCodes = false,
  } = {},
) {
  const { site, remote, url } = target;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dayfold-config-'));
  const s = path.join(temp, 'supabase');
  fs.mkdirSync(s);
  function stage(body) {
    fs.writeFileSync(path.join(s, 'config.jsonc'), body);
  }
  function query(file, readOnly = true) {
    const raw = run([
      'db',
      'query',
      remote,
      '--file',
      file,
      readOnly ? '--read-only' : '--yes',
      '--output',
      'json',
    ]);
    return jsonRows(raw)[0];
  }
  try {
    console.log('Checking project ' + target.ref + ' for ' + site);
    const info = query('supabase/inspect.sql');
    const configured = validateProject(info, target);
    const key = publicKey(jsonRows(run(['projects', 'api-keys', remote, '--output', 'json'])));
    run(['db', 'push', remote, '--skip-vault', '--dry-run']);
    if (emailCodes) {
      console.log('Both sign-in templates will be replaced on apply. Configure custom SMTP first.');
      fs.mkdirSync(path.join(s, 'templates'));
      fs.copyFileSync(
        path.join(backend, 'templates', 'sign-in.html'),
        path.join(s, 'templates', 'sign-in.html'),
      );
    }
    const authSettings = settings(site, { emailCodes });
    stage(authSettings);
    run(['config', 'diff', remote], temp);
    console.log(
      'Preflight passed. ' + (configured ? 'Keeping existing Vault keys.' : 'New Vault keys required.'),
    );
    if (!apply) return;
    const vault = configured ? null : freshVault(url, subject);
    console.log('Applying Dayfold migrations.');
    run(['db', 'push', remote, '--skip-vault', '--yes']);
    if (vault) {
      stage(settings(site, { vault: true }));
      fs.cpSync(path.join(backend, 'migrations'), path.join(s, 'migrations'), { recursive: true });
      run(['db', 'push', remote, '--yes'], temp, vault);
    }
    const installed = query('supabase/inspect.sql');
    if (
      !installed.grants ||
      !installed.planner ||
      !validateProject(installed, target) ||
      installed.public_key !== (vault?.DAYFOLD_VAPID_PUBLIC || info.public_key)
    )
      throw new Error('Project verification failed. Review the migrations and Vault before retrying.');
    stage(authSettings);
    console.log('Configuring confirmed email sign-in and exact redirect URLs.');
    run(['config', 'push', remote, '--yes'], temp);
    console.log('Installing the authenticated reminder worker and scheduler.');
    run(['functions', 'deploy', 'dayfold-reminders', remote, '--no-verify-jwt', '--use-api', '--yes']);
    run(['db', 'query', remote, '--file', 'supabase/schedule.sql', '--yes']);
    const { request_id: id } = query('supabase/check-delivery.sql', false);
    if (!/^[0-9]+$/.test(String(id))) throw new Error('pg_net did not accept the health check.');
    const check = path.join(temp, 'health.sql');
    fs.writeFileSync(
      check,
      `select status_code, timed_out, (error_msg is not null) as failed,
        exists (select from cron.job where active and jobname = 'dayfold-reminders'
        and schedule = '* * * * *') as scheduled from net._http_response where id = ${id};`,
    );
    let result;
    for (let i = 0; i < 30 && !result; i++) {
      await wait(4000);
      result = query(check);
    }
    if (result?.status_code !== 200 || !result.scheduled || result.timed_out || result.failed)
      throw new Error(
        'Worker health check did not pass. Review Edge Functions and pg_net before publishing.',
      );
    const request = async (endpoint, method = 'GET') =>
      requestFn(url + endpoint, {
        method,
        headers: { apikey: key, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
        ...(method === 'POST' ? { body: '{}' } : {}),
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
      });
    const auth = await request('/auth/v1/settings');
    const authConfig = auth.ok ? await auth.json() : null;
    if (!authConfig?.external?.email || authConfig.mailer_autoconfirm !== false)
      throw new Error('Email confirmation is not active.');
    for (const rpc of ['dayfold_read', 'dayfold_worker_config']) {
      const probe = await request('/rest/v1/rpc/' + rpc, 'POST');
      if (![401, 403].includes(probe.status)) throw new Error('Unexpected public access check for ' + rpc);
    }
    const denied = await request('/functions/v1/dayfold-reminders', 'POST');
    if (denied.status !== 401)
      throw new Error('The reminder worker did not reject an unauthenticated request.');
    write(renderConfig(target, key, installed.public_key));
    console.log(
      'Worker, Cron, Auth and anonymous access checks passed. Publish config.js and sw.js together.',
    );
  } finally {
    const dir = path.resolve(temp);
    if (
      path.dirname(dir) === path.resolve(os.tmpdir()) &&
      /^dayfold-config-[a-zA-Z0-9]+$/.test(path.basename(dir)) &&
      !fs.lstatSync(dir).isSymbolicLink()
    )
      fs.rmSync(dir, { recursive: true, force: true });
  }
}
module.exports = {
  parseArgs,
  parseTarget,
  freshVault,
  settings,
  validateProject,
  jsonRows,
  publicKey,
  renderConfig,
  deploy,
};
if (require.main === module) {
  Promise.resolve()
    .then(() => {
      const { target, apply, emailCodes } = parseArgs(process.argv.slice(2));
      return deploy(target, apply, { emailCodes });
    })
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
