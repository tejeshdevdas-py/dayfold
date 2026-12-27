'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dbFactory = require('./database.cjs');

test('shared boards isolate owners, pending users, editors and private planners', async (t) => {
  const db = await dbFactory();
  t.after(() => db.close());
  const [owner, editor, stranger] = [1, 2, 3].map((n) => 'a0000000-0000-4000-8000-00000000000' + n);
  for (const id of [owner, editor, stranger]) await db.query('insert into auth.users(id) values ($1)', [id]);
  const as = (sub, is_anonymous = false) =>
    db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub, is_anonymous })]);
  const rpc = async (op, id = null, rev = null, value = {}) =>
    (
      await db.query('select public.dayfold_shared($1,$2,$3,$4) as result', [
        op,
        id,
        rev,
        JSON.stringify(value),
      ])
    ).rows[0].result;
  const deny = (promise) => assert.rejects(promise, { code: '42501' });
  const body = { title: 'Board', tasks: [{ id: 'one', title: 'Draft', done: false, when: '2028-02-29' }] };
  await db.exec('set role anon');
  await deny(rpc('list'));
  await db.exec('set role authenticated');
  await as(stranger, true);
  await deny(rpc('list'));
  await as(owner);
  await deny(db.exec('select * from dayfold_private.shared_projects'));
  await deny(db.exec('select * from dayfold_private.shared_members'));
  await assert.rejects(rpc('create', null, null, { ...body, tasks: [...body.tasks, ...body.tasks] }));
  await assert.rejects(
    rpc('create', null, null, { ...body, tasks: [{ ...body.tasks[0], notes: 'private' }] }),
  );
  await assert.rejects(
    rpc('create', null, null, { ...body, tasks: [{ ...body.tasks[0], when: '2027-02-29' }] }),
  );
  const { id } = await rpc('create', null, null, body);
  assert.equal((await rpc('read', id)).role, 'owner');
  assert.equal((await rpc('invite', id, 1, { user: editor })).revision, 2);
  await as(stranger);
  assert.deepEqual(await rpc('list'), []);
  for (const op of ['read', 'accept', 'save', 'invite', 'delete', 'leave']) await deny(rpc(op, id, 2, body));
  await as(editor);
  const [invite] = await rpc('list');
  assert.equal(invite.role, 'pending');
  assert.equal(invite.tasks, undefined);
  await deny(rpc('read', id));
  await deny(rpc('save', id, 2, body));
  assert.equal((await rpc('accept', id, 2)).revision, 3);
  assert.equal((await rpc('read', id)).role, 'editor');
  for (const op of ['delete', 'remove', 'invite', 'accept']) await deny(rpc(op, id, 3, { user: stranger }));
  const next = { ...body, tasks: [{ ...body.tasks[0], done: true }] };
  assert.equal((await rpc('save', id, 3, next)).revision, 4);
  await as(owner);
  assert.deepEqual(await rpc('save', id, 3, body), { ok: false, revision: 4 });
  assert.deepEqual((await rpc('read', id)).tasks, next.tasks);
  assert.equal((await rpc('remove', id, 4, { user: editor })).revision, 5);
  await as(editor);
  await deny(rpc('save', id, 5, body));
  await deny(rpc('read', id));
  await as(owner);
  await rpc('invite', id, 5, { user: stranger });
  await as(stranger);
  assert.equal((await rpc('leave', id, 6)).revision, 7);
  await as(owner);
  assert.equal((await rpc('delete', id, 7)).ok, true);
  assert.deepEqual(await rpc('list'), []);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int as n from dayfold_private.planners')).rows[0].n, 0);
});
