const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function setup({ count = 6, role = 'admin', failUser = false, failPage = false } = {}) {
  const roles = Array.from({ length: count }, (_, i) => ({ user_id: `organizer-${i + 100}`, role: i ? 'admin' : 'super_admin' }));
  const requests = [], pages = [];
  let adminCreated = false;
  const admin = {
    from() {
      return {
        select() { return this; }, in() { return this; }, order() { return this; },
        async range(start, end) {
          pages.push(start);
          return { data: roles.slice(start, end + 1), error: failPage && start > 0 ? Error('Database unavailable') : null };
        },
      };
    },
    auth: { admin: {
      listUsers() { throw Error('Must not depend on the first Auth page'); },
      async getUserById(id) {
        requests.push(id);
        return {
          data: { user: { id, email: `${id}@example.test`, user_metadata: { name: id }, created_at: '2026-01-01' } },
          error: failUser && id === roles.at(-1).user_id ? Error('Auth unavailable') : null,
        };
      },
    } },
  };
  const dependencies = {
    '@/utils/supabase/admin': { createAdminClient: () => { adminCreated = true; return admin; } },
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: role ? { id: 'caller' } : null } }) },
      from: () => ({ select() { return this; }, eq() { return this; }, single: async () => ({ data: { role } }) }),
    }) },
    'next/cache': { revalidatePath() {} },
  };
  const source = fs.readFileSync(path.join(__dirname, '../src/app/admin/organizers/actions.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  vm.runInNewContext(outputText, { exports, require: (name) => {
    if (!(name in dependencies)) throw Error(`Unexpected dependency ${name}`);
    return dependencies[name];
  } });
  return { getOrganizers: exports.getOrganizers, requests, pages, get adminCreated() { return adminCreated; } };
}

test('includes every organizer even when their IDs are outside the first Auth page', async () => {
  const h = setup();
  const result = await h.getOrganizers();
  assert.equal(result.error, undefined);
  assert.equal(result.organizers.length, 6);
  assert.equal(new Set(h.requests).size, 6);
  assert.equal(result.organizers.filter((o) => o.role === 'super_admin').length, 1);
});

test('paginates organizer roles beyond a full page without dropping records', async () => {
  const h = setup({ count: 205 });
  const result = await h.getOrganizers();
  assert.equal(result.organizers.length, 205);
  assert.deepEqual(h.pages, [0, 100, 200]);
  assert.equal(new Set(h.requests).size, 205);
});

test('Auth and subsequent database page failures never masquerade as a complete list', async () => {
  for (const options of [{ failUser: true }, { count: 105, failPage: true }]) {
    const result = await setup(options).getOrganizers();
    assert.ok(result.error);
    assert.equal(result.organizers.length, 0);
  }
});

test('unauthenticated users and students never access the privileged client', async () => {
  for (const role of [null, 'student', 'scanner']) {
    const h = setup({ role });
    assert.ok((await h.getOrganizers()).error);
    assert.equal(h.adminCreated, false);
  }
});

test('a successfully loaded empty list remains distinguishable from a failure', async () => {
  const result = await setup({ count: 0, role: 'super_admin' }).getOrganizers();
  assert.equal(result.error, undefined);
  assert.equal(result.callerRole, 'super_admin');
  assert.equal(result.organizers.length, 0);
});
