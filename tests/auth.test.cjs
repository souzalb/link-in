const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  vm.runInNewContext(outputText, { exports, URL, console, Error, process: { env: {} }, require: (name) => {
    if (!(name in dependencies)) throw Error(`Unexpected dependency ${name}`);
    return dependencies[name];
  } });
  return exports;
}
const credentials = load('src/lib/auth/credentials.ts');
const accounts = load('src/lib/auth/student-accounts.ts', { 'server-only': {}, './credentials': credentials });
const email = 'student471@example.test';
function form(values) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
function backend(options = {}) {
  const users = Array.from({ length: 472 }, (_, i) => ({ id: `id-${i}`, email: `student${i}@example.test` }));
  const pages = [], updates = [], creations = [], writes = [];
  let privileged = 0;
  const admin = {
    auth: { admin: {
      async listUsers({ page, perPage }) {
        pages.push(page);
        return { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: options.listFailure ? Error('offline') : null };
      },
      async createUser(input) {
        creations.push(input);
        if (options.createFailure) return { error: { code: 'weak_password', message: 'weak' } };
        if (users.some((u) => u.email === input.email)) return { error: { code: 'email_exists', message: 'already registered' } };
        users.push({ id: 'new-user', email: input.email });
        return { data: { user: users.at(-1) }, error: null };
      },
      async updateUserById(id, input) {
        updates.push({ id, ...input });
        return { error: options.updateFailure ? { code: 'weak_password' } : null };
      },
    } },
    from: () => ({ select() { return this; }, eq() { return this; },
      async maybeSingle() { return { data: options.targetRole ? { role: options.targetRole } : null, error: options.roleFailure ? Error('offline') : null }; },
    }),
  };
  const session = {
    async rpc(name, input) {
      assert.equal(name, 'admin_set_student_allocation');
      writes.push({ student_email: input.p_email, total_quota: input.p_quota });
      return { data: { total_quota: input.p_quota }, error: null };
    },
    auth: { getUser: async () => ({ data: { user: options.anonymous ? null : { id: 'caller' } } }) },
    from(table) {
      return {
        select() { return this; }, eq() { return this; },
        async single() {
          if (table === 'events') return { data: { estimated_graduates: 1000, invites_per_student: 3, allocations: [] } };
          return { data: { role: options.callerRole ?? 'admin' } };
        },
        async maybeSingle() {
          if (table === 'allocations') return { data: options.unlinked ? null : { id: 'allocation' }, error: options.allocationFailure ? Error('offline') : null };
          return { data: { role: options.callerRole ?? 'admin' }, error: null };
        },
        async upsert(value) { writes.push(value); return { error: null }; },
      };
    },
  };
  const deps = {
    '@/utils/supabase/server': { createClient: async () => session },
    '@/utils/supabase/admin': { createAdminClient: () => { privileged++; return admin; } },
    '@/lib/auth/credentials': credentials,
    '@/lib/auth/student-accounts': accounts,
    'next/cache': { revalidatePath() {} },
    'next/navigation': { redirect() { throw Error('redirect'); } },
  };
  return { admin, deps, users, pages, updates, creations, writes, get privileged() { return privileged; } };
}

test('login normalizes only the email and preserves password zeroes/spaces', async () => {
  let sent;
  const { login } = load('src/app/login/actions.ts', {
    '@/lib/auth/credentials': credentials,
    '@/utils/supabase/server': { createClient: async () => ({ auth: { signInWithPassword: async (data) => { sent = data; return { error: null }; } } }) },
    'next/cache': { revalidatePath() {} },
    'next/navigation': { redirect: () => { throw Error('REDIRECT_OK'); } },
  });
  await assert.rejects(login(form({ email: '  ALUNO@EXAMPLE.TEST ', password: '001234 ' })), /REDIRECT_OK/);
  assert.equal(sent.email, 'aluno@example.test');
  assert.equal(sent.password, '001234 ');
});

test('invalid login input does not call Auth; network failures return a recoverable error', async () => {
  let called = 0;
  const { login } = load('src/app/login/actions.ts', {
    '@/lib/auth/credentials': credentials,
    '@/utils/supabase/server': { createClient: async () => { called++; throw Error('offline'); } },
    'next/cache': {}, 'next/navigation': {},
  });
  assert.ok((await login(form({ email: 'invalid', password: '' }))).error);
  assert.equal(called, 0);
  assert.match((await login(form({ email, password: '001234' }))).error, /conectar/);
});

test('login distinguishes invalid credentials, rate limits and unconfirmed email', async () => {
  for (const [code, expected] of [['invalid_credentials', /incorretos/], ['over_request_rate_limit', /Muitas tentativas/], ['email_not_confirmed', /confirmado/]]) {
    const { login } = load('src/app/login/actions.ts', {
      '@/lib/auth/credentials': credentials,
      '@/utils/supabase/server': { createClient: async () => ({ auth: { signInWithPassword: async () => ({ error: { code } }) } }) },
      'next/cache': {}, 'next/navigation': {},
    });
    assert.match((await login(form({ email, password: '001234' }))).error, expected);
  }
});

test('lookup finds account 472 and reuses the directory inside a bulk request', async () => {
  const h = backend();
  const lookup = accounts.studentAccountLookup(h.admin);
  assert.equal((await lookup(` ${email.toUpperCase()} `)).id, 'id-471');
  assert.equal((await lookup('student0@example.test')).id, 'id-0');
  assert.deepEqual(h.pages, [1, 2, 3]);
});

test('existing student keeps password; new student receives initial password including zeroes', async () => {
  const h = backend();
  assert.equal((await accounts.ensureStudentAccount(h.admin, email, '001234')).success, true);
  assert.equal(h.updates.length, 0);
  assert.equal((await accounts.ensureStudentAccount(h.admin, ' NEW@EXAMPLE.TEST ', '001234')).created, true);
  assert.equal(h.creations.at(-1).email, 'new@example.test');
  assert.equal(h.creations.at(-1).password, '001234');
  assert.equal(h.creations.at(-1).email_confirm, true);
});

test('account lookup and role failures never appear as successful enrollment', async () => {
  for (const options of [{ listFailure: true }, { roleFailure: true }, { targetRole: 'admin' }, { targetRole: 'scanner' }]) {
    const h = backend(options);
    assert.ok((await accounts.ensureStudentAccount(h.admin, email, '001234')).error);
    assert.equal(h.updates.length, 0);
  }
});

test('bulk and individual allocation preserve existing passwords and normalize email', async () => {
  const h = backend();
  const actions = load('src/app/admin/events/[id]/actions.ts', h.deps);
  assert.equal((await actions.bulkAllocate('event', `${email},001234`, 2)).success, true);
  assert.equal((await actions.singleAllocate('event', ` ${email.toUpperCase()} `, '001234', 2)).success, true);
  assert.equal(h.updates.length, 0);
  assert.equal(h.writes.length, 2);
  assert.equal(h.writes[1].student_email, email);
});

test('failed account preparation blocks allocation writes and reports bulk failure', async () => {
  const h = backend({ listFailure: true });
  const actions = load('src/app/admin/events/[id]/actions.ts', h.deps);
  const result = await actions.bulkAllocate('event', `${email},001234`, 2);
  assert.equal(result.success, false);
  assert.ok(result.error);
  assert.ok((await actions.singleAllocate('event', email, '001234', 2)).error);
  assert.equal(h.writes.length, 0);
});

const resetForm = (overrides = {}) => form({ email, password: 'new-safe-password', confirmation: 'new-safe-password', ...overrides });
test('admin can reset a linked student beyond the first Auth page', async () => {
  const h = backend();
  const { resetStudentPassword } = load('src/app/admin/events/[id]/student-access-actions.ts', h.deps);
  const result = await resetStudentPassword('event', resetForm());
  assert.equal(result.success, true);
  assert.equal(h.updates[0].id, 'id-471');
  assert.equal(h.updates[0].password, 'new-safe-password');
  assert.equal(h.updates[0].email_confirm, true);
  assert.equal(JSON.stringify(result).includes('new-safe-password'), false);
});

test('reset rejects missing sessions, unauthorized callers, unrelated students and privileged targets', async () => {
  for (const options of [{ anonymous: true }, { callerRole: 'student' }, { callerRole: 'scanner' }, { unlinked: true }, { allocationFailure: true }, { targetRole: 'admin' }, { targetRole: 'super_admin' }, { targetRole: 'scanner' }]) {
    const h = backend(options);
    const { resetStudentPassword } = load('src/app/admin/events/[id]/student-access-actions.ts', h.deps);
    assert.ok((await resetStudentPassword('event', resetForm())).error);
    assert.equal(h.updates.length, 0);
    if (options.anonymous || options.callerRole || options.unlinked || options.allocationFailure) assert.equal(h.privileged, 0);
  }
});

test('reset validates confirmation and surfaces Auth update failures', async () => {
  const h = backend({ updateFailure: true });
  const { resetStudentPassword } = load('src/app/admin/events/[id]/student-access-actions.ts', h.deps);
  assert.ok((await resetStudentPassword('event', resetForm({ confirmation: 'different' }))).error);
  assert.ok((await resetStudentPassword('event', resetForm({ password: '123', confirmation: '123' }))).error);
  assert.equal(h.privileged, 0);
  assert.ok((await resetStudentPassword('event', resetForm())).error);
});

test('reset repairs a missing account only for an allocated student', async () => {
  const h = backend();
  const { resetStudentPassword } = load('src/app/admin/events/[id]/student-access-actions.ts', h.deps);
  const result = await resetStudentPassword('event', resetForm({ email: 'missing@example.test' }));
  assert.equal(result.success, true);
  assert.equal(h.creations.length, 1);
  assert.equal(h.updates.length, 0);
});

test('callback allows internal routes but blocks external and disguised redirect URLs', () => {
  const origin = 'https://app.example.test';
  for (const value of ['https://evil.test', '//evil.test', '/\\evil.test', '/\n/evil.test', 'javascript:alert(1)']) {
    assert.equal(credentials.safeAuthRedirect(value, origin).href, `${origin}/`);
  }
  assert.equal(credentials.safeAuthRedirect('/student?x=1', origin).href, `${origin}/student?x=1`);
});

test('protected routes enforce roles and keep refreshed cookies when redirecting', async () => {
  for (const [pathname, role, expected] of [
    ['/admin/events', 'student', '/'], ['/scanner', 'student', '/'],
    ['/admin/events', 'admin', null], ['/scanner', 'scanner', null],
    ['/scanner', 'super_admin', null], ['/student', null, '/login'],
  ]) {
    const response = (destination) => {
      const cookies = [];
      return { destination, cookies: { getAll: () => cookies, set: (name, value, options) => cookies.push(typeof name === 'object' ? name : { name, value, ...options }) } };
    };
    const { updateSession } = load('src/utils/supabase/middleware.ts', {
      '@supabase/ssr': { createServerClient: (_url, _key, { cookies }) => ({
        auth: { getUser: async () => {
          cookies.setAll([{ name: 'session', value: 'refreshed', options: { httpOnly: true } }]);
          return { data: { user: role ? { id: 'user' } : null } };
        } },
        from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { role }, error: null }) }),
      }) },
      'next/server': { NextResponse: { next: () => response(null), redirect: (url) => response(url.pathname) } },
    });
    const request = { url: `https://app.example.test${pathname}`, nextUrl: { pathname }, cookies: { getAll: () => [], set() {} } };
    const result = await updateSession(request);
    assert.equal(result.destination, expected);
    assert.equal(result.cookies.getAll()[0].value, 'refreshed');
  }
});
