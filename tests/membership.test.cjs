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
