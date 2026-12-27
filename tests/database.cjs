const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const home = require('node:path').join(__dirname, '..', 'supabase') + '/';
const read = (p) => fs.readFileSync(home + p, 'utf8');
async function createDatabase() {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,
   is_anonymous boolean default false, deleted_at timestamptz, created_at timestamptz default now());
 create function auth.jwt() returns jsonb language sql stable as $$
   select nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 $$;
 create function auth.uid() returns uuid language sql stable as $$
   select (auth.jwt()->>'sub')::uuid;
 $$;
 grant usage on schema auth to authenticated;
 `);
    for (const f of fs.readdirSync(home + 'migrations').sort()) {
      console.log('Applying', f);
      await db.exec(read('migrations/' + f));
    }
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
module.exports = createDatabase;
if (require.main === module)
  (async () => {
    const db = await createDatabase();
    try {
      {
        console.log('Testing...');
        await db.exec(read('tests/planner.sql'));
      }
      console.log('Testing schedule with mocked Vault, Cron and pg_net...');
      await db.exec(`
 create schema vault;
 create table vault.decrypted_secrets(name text,decrypted_secret text);
 insert into vault.decrypted_secrets values
 ('dayfold_project_url','https://testref.supabase.co'),('dayfold_cron_secret',repeat('a',64)),
 ('dayfold_vapid_public','public'),('dayfold_vapid_private','private'),('dayfold_vapid_subject','mailto:test@example.org');
 create schema net;
 create table net.calls(url text, headers jsonb, body jsonb, timeout_milliseconds int);
 create function net.http_post(url text,headers jsonb, body jsonb,timeout_milliseconds int)
 returns void language sql as $$insert into net.calls values ($1,$2,$3,$4)$$;
 create schema cron;
 create function cron.schedule(name text, frequency text, command text) returns int language sql as $$select 1$$;
 `);
      const schedule = read('schedule.sql').replace(/^create extension.*$/gm, '');
      await db.exec(schedule);
      await db.exec(schedule);
      await db.exec(`
 begin;
 set local role service_role;
 do $$begin
 if public.dayfold_worker_config()->>'privateKey' <> 'private' then raise exception 'Vault failed'; end if;
 end$$;
 reset role;
 do $$begin
 if has_function_privilege('authenticated','public.dayfold_worker_config()','execute') then raise exception 'Vault leaked'; end if;
 end$$;
 select dayfold_private.tick();
 insert into auth.users(id) values ('a0000000-0000-4000-8000-000000000001');
 insert into dayfold_private.premium_accounts(user_id) values ('a0000000-0000-4000-8000-000000000001');
 insert into dayfold_private.planners(owner_id) values ('a0000000-0000-4000-8000-000000000001');
 insert into dayfold_private.devices(id,owner_id,endpoint,p256dh,auth_key)
 values('d0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','test','test','test');
 insert into dayfold_private.deliveries(device_id,task_id,title,due_at,available_at)
 values('d0000000-0000-4000-8000-000000000001','task','title',now(),now());
 select dayfold_private.tick();
 do $$begin
 if (select count(*) from net.calls) <> 1 or not exists(select from net.calls
 where url='https://testref.supabase.co/functions/v1/dayfold-reminders'
 and timeout_milliseconds=115000
 and headers->>'Authorization'='Bearer '||repeat('a',64)) then raise exception 'Cron failed'; end if;
 end$$;
 rollback;`);
      console.log('PASS');
    } catch (e) {
      console.error(e.message, e.detail, e.hint, e.where, e.internalQuery, e.position);
      process.exitCode = 1;
    } finally {
      await db.close();
    }
  })();
