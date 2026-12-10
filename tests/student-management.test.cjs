const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const vm = require('node:vm');
const ts = require('typescript');

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let db;
async function actor(id, email) {
  await db.query("select set_config('test.uid', $1, false), set_config('test.email', $2, false)", [id, email]);
}
async function one(query, params = []) { return (await db.query(query, params)).rows[0]; }
before(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email text UNIQUE);
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES auth.users ON DELETE CASCADE);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('email', current_setting('test.email', true)) $$;`);
  await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/00000000000000_initial_schema.sql'), 'utf8'));
  await db.exec(`ALTER TYPE user_role ADD VALUE 'super_admin';
    ALTER TABLE events ADD estimated_graduates integer NOT NULL DEFAULT 0, ADD invites_per_student integer NOT NULL DEFAULT 3;
    ALTER TABLE tickets ADD guest_phone text;
    CREATE TABLE owned_objects(id integer, owner_id uuid REFERENCES auth.users(id));
    GRANT USAGE ON SCHEMA public, auth TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;`);
  await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261209000000_student_management.sql'), 'utf8'));
});
beforeEach(async () => {
  await db.exec('RESET ROLE; TRUNCATE auth.users, public.events CASCADE;');
  for (const [n, email] of [[1, 'admin@example.test'], [2, 'student@example.test'], [3, 'scanner@example.test'], [4, 'other@example.test']]) {
    await db.query('insert into auth.users values ($1,$2)', [uuid(n), email]);
  }
  await db.query("insert into user_roles(user_id,role) values ($1,'admin'),($2,'scanner')", [uuid(1), uuid(3)]);
  await db.query("insert into events(id,title,date,estimated_graduates,invites_per_student) values ($1,'Evento A','2026-12-20T20:00:00Z',10,1),($2,'Evento B','2026-12-21T20:00:00Z',20,1)", [uuid(10), uuid(11)]);
  await db.query("insert into allocations(id,event_id,student_email,total_quota,used_quota) values ($1,$2,'student@example.test',5,2),($3,$4,'student@example.test',4,1)", [uuid(20), uuid(10), uuid(21), uuid(11)]);
  await db.query("insert into tickets(id,event_id,allocated_by,status,checked_in_at) values ($1,$2,'student@example.test','issued',null),($3,$2,'student@example.test','checked_in',now()),($4,$5,'student@example.test','issued',null)", [uuid(30), uuid(10), uuid(31), uuid(32), uuid(11)]);
  await db.query('insert into auth.sessions(user_id) values($1)', [uuid(2)]);
  await actor(uuid(1), 'admin@example.test');
});
after(async () => { await db?.close(); });

test('global deletion atomically cancels unused tickets, returns quota and preserves consumed capacity', async () => {
  const { result } = await one('select delete_student_account($1,$2) as result', ['student@example.test', uuid(2)]);
  assert.deepEqual(result, { returned_quota: 8, cancelled_tickets: 2, preserved_checkins: 1 });
  assert.equal((await one('select count(*)::int as n from auth.users where id=$1', [uuid(2)])).n, 0);
  assert.equal((await one('select count(*)::int as n from auth.sessions')).n, 0);
  assert.equal((await one('select count(*)::int as n from allocations where archived_at is null')).n, 0);
  assert.equal((await one('select sum(total_quota)::int as n from allocations')).n, 1);
  assert.equal((await one("select count(*)::int as n from tickets where status='checked_in'")).n, 1);
  assert.equal((await one("select count(*)::int as n from tickets where status='revoked'")).n, 2);
  assert.equal((await one('select count(*)::int as n from student_deletions')).n, 1);
});

test('retry after a lost deletion response is idempotent', async () => {
  await db.query('select delete_student_account($1,$2)', ['student@example.test', uuid(2)]);
  const { result } = await one('select delete_student_account($1,$2) as result', ['student@example.test', uuid(2)]);
  assert.equal(result.already_deleted, true);
  assert.equal((await one('select count(*)::int as n from student_deletions')).n, 1);
});

test('Auth foreign-key failure rolls back tickets, quotas and deletion history', async () => {
  await db.query('insert into owned_objects values(1,$1)', [uuid(2)]);
  await assert.rejects(db.query('select delete_student_account($1,$2)', ['student@example.test', uuid(2)]), /foreign key/i);
  assert.equal((await one('select sum(total_quota)::int as n from allocations')).n, 9);
  assert.equal((await one("select count(*)::int as n from tickets where status='issued'")).n, 2);
  assert.equal((await one('select count(*)::int as n from student_deletions')).n, 0);
  assert.equal((await one('select count(*)::int as n from auth.users where id=$1', [uuid(2)])).n, 1);
});

test('deletion rejects unauthorized callers, privileged accounts and stale account IDs', async () => {
  await actor(uuid(2), 'student@example.test');
  await assert.rejects(db.query('select delete_student_account($1,$2)', ['other@example.test', uuid(4)]), /restrito/);
  await actor(uuid(1), 'admin@example.test');
  await assert.rejects(db.query('select delete_student_account($1,$2)', ['scanner@example.test', uuid(3)]), /administrativas/);
  await assert.rejects(db.query('select delete_student_account($1,$2)', ['student@example.test', uuid(4)]), /conta mudou/);
});

test('archival handles legacy case-variant duplicates without double-counting check-ins', async () => {
  await db.query("insert into allocations(event_id,student_email,total_quota,used_quota) values($1,'STUDENT@example.test',0,0)", [uuid(10)]);
  const { result } = await one('select delete_student_account($1,$2) as result', ['student@example.test', uuid(2)]);
  assert.equal(result.returned_quota, 8);
  assert.equal((await one('select sum(total_quota)::int as n from allocations')).n, 1);
});

test('quota adjustment rejects reductions below issued tickets and capacity overflow', async () => {
  await assert.rejects(db.query("select admin_set_student_allocation($1,$2,1,'set')", [uuid(10), 'student@example.test']), /menor/);
  await assert.rejects(db.query("select admin_set_student_allocation($1,$2,11,'set')", [uuid(10), 'student@example.test']), /capacidade/);
  const { result } = await one("select admin_set_student_allocation($1,$2,3,'set') as result", [uuid(10), 'student@example.test']);
  assert.equal(result.total_quota, 3);
  assert.equal(result.used_quota, 2);
});

test('competing issuance requests cannot exceed the allocated quota', async () => {
  await actor(uuid(2), 'student@example.test');
  const outcomes = await Promise.allSettled(Array.from({ length: 10 }, () => db.query('select issue_student_ticket($1,$2,$3,$4)', [uuid(20), uuid(10), 'Convidado', ''])));
  assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 3);
  assert.equal((await one('select used_quota from allocations where id=$1', [uuid(20)])).used_quota, 5);
});

test('issue rejects a mismatched event and another student allocation', async () => {
  await actor(uuid(2), 'student@example.test');
  await assert.rejects(db.query('select issue_student_ticket($1,$2,$3,$4)', [uuid(20), uuid(11), 'Convidado', '']), /Vínculo/);
  await actor(uuid(4), 'other@example.test');
  await assert.rejects(db.query('select issue_student_ticket($1,$2,$3,$4)', [uuid(20), uuid(10), 'Convidado', '']), /Vínculo/);
});

test('revocation and quota return are atomic and cannot refund twice', async () => {
  await actor(uuid(2), 'student@example.test');
  await db.query('select revoke_student_ticket($1,$2)', [uuid(30), uuid(20)]);
  await assert.rejects(db.query('select revoke_student_ticket($1,$2)', [uuid(30), uuid(20)]), /cancelado/);
  assert.equal((await one('select used_quota from allocations where id=$1', [uuid(20)])).used_quota, 1);
  await db.query('select return_student_quota($1)', [uuid(20)]);
  assert.equal((await one('select total_quota from allocations where id=$1', [uuid(20)])).total_quota, 4);
});

test('a deleted user cannot issue tickets with an unexpired access token', async () => {
  await db.query('select delete_student_account($1,$2)', ['student@example.test', uuid(2)]);
  await actor(uuid(2), 'student@example.test');
  await assert.rejects(db.query('select issue_student_ticket($1,$2,$3,$4)', [uuid(20), uuid(10), 'Convidado', '']), /expirada/);
  await db.exec('SET ROLE authenticated;');
  assert.equal((await one('select count(*)::int as n from tickets')).n, 0);
  assert.equal((await one('select count(*)::int as n from allocations')).n, 0);
});

test('student cannot bypass transactional issuance using a direct table insert', async () => {
  await actor(uuid(2), 'student@example.test');
  await db.exec('SET ROLE authenticated;');
  await assert.rejects(db.query("insert into tickets(event_id,allocated_by,status) values($1,'student@example.test','issued')", [uuid(10)]), /row-level security/);
});

const source = fs.readFileSync(path.join(__dirname, '../src/lib/admin/types.ts'), 'utf8');
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: exportsObject });
test('dashboard deduplicates students, retains historical capacity and counts actual ticket statuses', () => {
  const data = { events: [{ id: 'e', date: '2026-12-01T02:00:00Z', estimated_graduates: 10, invites_per_student: 1 }], allocations: [
    { event_id: 'e', student_email: 'A@example.test', total_quota: 4 }, { event_id: 'e', student_email: 'a@example.test', total_quota: 0 },
    { event_id: 'e', student_email: 'deleted@example.test', total_quota: 1, archived_at: '2026-11-01' },
  ], tickets: [{ event_id: 'e', status: 'checked_in' }, { event_id: 'e', status: 'revoked' }] };
  const metrics = exportsObject.dashboardMetrics(data, '', '2026-11');
  assert.equal(metrics.students, 1);
  assert.equal(metrics.available, 5);
  assert.equal(metrics.statuses[1].count, 1);
  assert.equal(metrics.statuses[2].count, 1);
  assert.equal(exportsObject.dashboardMetrics(data, '', '2026-12').events.length, 0);
});

test('activity groups timestamps by Brasília day and zero-fills days without records', () => {
  const series = exportsObject.activitySeries([{ created_at: '2026-12-10T01:00:00Z', checked_in_at: '2026-12-10T04:00:00Z' }], 3, '2026-12-10T20:00:00Z');
  assert.equal(series.length, 3);
  assert.equal(series[1].day, '2026-12-09');
  assert.equal(series[1].created, 1);
  assert.equal(series[2].checkedIn, 1);
});
