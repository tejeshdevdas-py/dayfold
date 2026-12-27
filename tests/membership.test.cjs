'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const database = require('./database.cjs');
const alice = '00000000-0000-4000-8000-000000000001';
const bob = '00000000-0000-4000-8000-000000000002';

test('subscriptions are service-only, preserve grants and expire independently of manual access', async (t) => {
  const db = await database();
  t.after(() => db.close());
  const sql = async (statement, args = []) =>
    Object.values((await db.query(statement, args)).rows[0] || {})[0];
  const asUser = async (uid) =>
    db.exec(
      "reset role;set role authenticated;set request.jwt.claims='" +
        JSON.stringify({ sub: uid, role: 'authenticated', user_metadata: { owner: true } }) +
        "'",
    );
  const service = async () => db.exec('reset role; set role service_role');
  await db.query('insert into auth.users(id) values ($1), ($2)', [alice, bob]);
  await db.query('insert into dayfold_private.membership_owner(user_id) values ($1)', [alice]);
  await assert.rejects(db.query('insert into dayfold_private.membership_owner(user_id) values ($1)', [bob]), {
    code: '23505',
  });
  await db.exec('set role anon');
  await assert.rejects(sql('select public.dayfold_membership()'), { code: '42501' });
  await asUser(bob);
  const premium = () => sql('select public.dayfold_premium()');
  const info = () => sql('select public.dayfold_membership()');
  const change = (version, state, time) =>
    sql("select public.dayfold_billing_state('cus_Member',$1,$2,now()+make_interval(days=>$3),false,true)", [
      version,
      state,
      time,
    ]);
  assert.equal((await info()).owner, false);
  await assert.rejects(sql('select public.dayfold_admin()'), { code: '42501' });
  await assert.rejects(change(0, 'active', 30), { code: '42501' });
  await assert.rejects(sql("select public.dayfold_billing_account($1,null,'cus_Member')", [bob]), {
    code: '42501',
  });
  await assert.rejects(sql('select * from dayfold_private.membership_owner'), { code: '42501' });
  await service();
  await sql("select public.dayfold_billing_account($1,null,'cus_Member')", [bob]);
  const same = await sql("select public.dayfold_billing_account($1,null,'cus_Other')", [bob]);
  assert.equal(same.customer, 'cus_Member');
  assert.equal(await change(0, 'trialing', 14), true);
  assert.equal(await change(0, 'canceled', 0), false);
  await asUser(bob);
  assert.equal(await premium(), true);
  assert.equal((await info()).trialUsed, true);
  assert.ok(!JSON.stringify(await info()).includes('cus_Member'));
  await service();
  assert.equal(await change(1, 'active', -1), true);
  await asUser(bob);
  assert.equal(await premium(), false);
  await db.exec('reset role');
  await db.query('insert into dayfold_private.premium_accounts(user_id) values ($1)', [bob]);
  await service();
  assert.equal(await change(2, 'canceled', 0), true);
  await asUser(bob);
  assert.equal(await premium(), true);
  assert.equal((await info()).manual, true);
  await asUser(alice);
  assert.equal((await info()).owner, true);
  assert.equal(await premium(), false);
  const summary = await sql('select public.dayfold_admin()');
  assert.equal(summary.premium, 1);
  assert.equal(summary.accounts, 2);
  for (const marker of [alice, bob, 'cus_Member', 'seed', 'email', 'endpoint', 'title'])
    assert.ok(!JSON.stringify(summary).includes(marker));
});

test('processing bridges only a matching renewal, never a new or failed subscription', async (t) => {
  const db = await database();
  t.after(() => db.close());
  const sql = async (q, args = []) => Object.values((await db.query(q, args)).rows[0])[0];
  const asUser = (id) => db.exec(
    "reset role; set role authenticated; set request.jwt.claims='" +
      JSON.stringify({ sub: id, role: 'authenticated' }) + "'",
  );
  const service = () => db.exec('reset role; set role service_role');
  const now = Date.now();
  const hours = (n) => new Date(now + n * 3600000).toISOString();
  const boundary = hours(-0.5), deadline = hours(1.5);
  const save = (revision, state, expires, subscription = 'sub_Original') =>
    sql("select public.dayfold_billing_subscription('cus_Renewal',$1,$2,$3,false,true,$4)",
      [revision, state, expires, subscription]);
  let revision = 0;
  const change = async (...snapshot) => {
    await service();
    assert.equal(await save(revision, ...snapshot), true);
    revision++;
  };
  const verify = async (state, premium, until, manual = false) => {
    await asUser(bob);
    const info = await sql('select public.dayfold_membership()');
    assert.equal(info.status, state);
    assert.equal(info.premium, premium);
    assert.equal(info.manual, manual);
    assert.equal(await sql('select public.dayfold_premium()'), premium);
    assert.equal(info.until && new Date(info.until).toISOString(), until);
    assert.ok(!JSON.stringify(info).includes('sub_'));
    await asUser(alice);
    const summary = await sql('select public.dayfold_admin()');
    assert.equal(summary.premium, Number(premium));
    const valid = until !== null && Date.parse(until) > now;
    assert.equal(summary.processing, Number(valid && state === 'processing'));
    assert.equal(summary.subscribers, Number(valid && state === 'active'));
    assert.equal(summary.trials, Number(valid && state === 'trialing'));
    assert.ok(!JSON.stringify(summary).includes('sub_'));
  };
  await db.query('insert into auth.users(id) values ($1), ($2)', [alice, bob]);
  await db.query('insert into dayfold_private.membership_owner(user_id) values ($1)', [alice]);
  assert.equal(await sql("select relrowsecurity from pg_class where oid='dayfold_private.billing_accounts'::regclass"), true);
  await db.exec('set role anon');
  await assert.rejects(save(0, 'active', hours(24)), { code: '42501' });
  await asUser(bob);
  await assert.rejects(save(0, 'active', hours(24)), { code: '42501' });
  await assert.rejects(sql('select subscription_id from dayfold_private.billing_accounts'), { code: '42501' });
  await service();
  await sql("select public.dayfold_billing_account($1,null,'cus_Renewal')", [bob]);

  // A new account cannot start with a draft invoice. A duplicate cannot fix missing evidence.
  await change('processing', deadline);
  await change('processing', deadline);
  await verify('processing', false, null);
  await change('trialing', boundary);
  await change('processing', deadline);
  await verify('processing', true, deadline);
  await service();
  assert.equal(await save(revision - 1, 'past_due', null), false);
  await change('processing', deadline);
  await verify('processing', true, deadline);
  await change('active', hours(720));
  await verify('active', true, hours(720));

  // No cross-subscription carry-over, new anchor, sliding cutoff or missing identifier.
  for (const [expires, id] of [[deadline, 'sub_Other'], [hours(2), 'sub_Original'], [deadline, null]]) {
    await change('active', boundary);
    await change('processing', expires, id);
    await verify('processing', false, null);
  }
  await change('active', boundary);
  await change('processing', deadline);
  await verify('processing', true, deadline);
  await change('processing', hours(3.5));
  await verify('processing', false, null);
  await change('trialing', hours(-3));
  await change('processing', hours(-1));
  await verify('processing', false, hours(-1));

  // Legacy service writes remain usable, without asserting a subscription identity.
  await service();
  assert.equal(await sql("select public.dayfold_billing_state('cus_Renewal',$1,'active',$2,false,true)",
    [revision++, boundary]), true);
  await change('processing', deadline);
  await verify('processing', false, null);
  for (const state of ['past_due', 'unpaid', 'paused', 'canceled']) {
    await change('active', boundary);
    await change('processing', deadline);
    await change(state, hours(720));
    await verify(state, false, null);
    await change('processing', deadline);
    await verify('processing', false, null);
  }

  await db.exec('reset role');
  await db.query('insert into dayfold_private.premium_accounts(user_id) values ($1)', [bob]);
  await change('active', boundary);
  await change('processing', deadline);
  await verify('processing', true, deadline, true);
  await change('past_due', null);
  await verify('past_due', true, null, true);
});
