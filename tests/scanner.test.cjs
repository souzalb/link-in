const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Execute the production TS modules; only camera/network boundaries are replaced.
function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, require: (name) => {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    }, setTimeout, clearTimeout, URL, console,
  }, { filename: file });
  return exports;
}
const { ScannerSession } = load('src/components/scanner/scanner-session.ts');
const tokenModule = load('src/lib/ticket-token.ts');
const token = 'b61a2c8c-315b-41ae-8487-2ff25bc467fa';
const tick = () => new Promise(setImmediate);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function harness(validate = async () => ({ success: true, message: 'OK' }), options = {}) {
  const cameras = [], states = [];
  let validations = 0;
  const session = new ScannerSession(() => {
    const camera = {
      stopped: 0,
      start: async (decode) => { camera.decode = decode; await options.start?.(); },
      dispose: async () => { camera.stopped++; await options.stop?.(); },
    };
    cameras.push(camera);
    return camera;
  }, async (text) => { validations++; return validate(text); }, (s) => states.push(s), options.timeout ?? 20000);
  return { session, cameras, states, get validations() { return validations; }, get last() { return states.at(-1); } };
}

test('100 successive scans: bursts cause exactly one validation and one camera release per cycle', async () => {
  const h = harness();
  for (let cycle = 0; cycle < 100; cycle++) {
    await Promise.all([h.session.start(), h.session.start(), h.session.start()]);
    const camera = h.cameras.at(-1);
    for (let frame = 0; frame < 30; frame++) camera.decode(token);
    await tick();
    assert.equal(h.last.phase, 'result');
    assert.equal(h.last.result.success, true);
    assert.equal(camera.stopped, 1);
    assert.equal(h.validations, cycle + 1);
  }
  assert.equal(h.cameras.length, 100);
  await h.session.dispose();
  assert.equal(h.cameras.at(-1).stopped, 1);
});

test('stopping during camera acquisition waits for start and releases exactly once', async () => {
  const permission = deferred();
  const h = harness(undefined, { start: () => permission.promise });
  const starting = h.session.start();
  const stopping = h.session.stop();
  await h.session.start();
  assert.equal(h.cameras.length, 1);
  permission.resolve();
  await Promise.all([starting, stopping]);
  assert.equal(h.last.phase, 'idle');
  assert.equal(h.cameras[0].stopped, 1);
  h.cameras[0].decode(token);
  await tick();
  assert.equal(h.validations, 0);
});

test('unmount during startup releases late camera without publishing state', async () => {
  const permission = deferred();
  const h = harness(undefined, { start: () => permission.promise });
  const starting = h.session.start();
  const disposing = h.session.dispose();
  const count = h.states.length;
  permission.resolve();
  await Promise.all([starting, disposing]);
  assert.equal(h.states.length, count);
  assert.equal(h.cameras[0].stopped, 1);
});

test('failed camera startup can be retried', async () => {
  let fail = true;
  const h = harness(undefined, { start: async () => { if (fail) throw Error('Denied'); } });
  await h.session.start();
  assert.equal(h.last.result.technical, true);
  fail = false;
  await h.session.start();
  assert.equal(h.last.phase, 'scanning');
  await h.session.dispose();
});

test('network rejection recovers and stale callbacks cannot validate a new session', async () => {
  const h = harness(async () => { throw Error('Offline'); });
  await h.session.start();
  h.cameras[0].decode(token);
  await tick();
  assert.equal(h.last.result.technical, true);
  await h.session.start();
  h.cameras[0].decode(token);
  await tick();
  assert.equal(h.last.phase, 'scanning');
  assert.equal(h.validations, 1);
  await h.session.dispose();
});

test('timeout unlocks UI, does not retry automatically, and ignores late success', async () => {
  const response = deferred();
  const h = harness(() => response.promise, { timeout: 10 });
  await h.session.start();
  h.cameras[0].decode(token);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(h.last.result.technical, true);
  assert.equal(h.validations, 1);
  await h.session.start();
  response.resolve({ success: true, message: 'Late success' });
  await tick();
  assert.equal(h.last.phase, 'scanning');
  await h.session.dispose();
});

test('camera stop failure does not authorize entry and allows another attempt', async () => {
  const h = harness(undefined, { stop: async () => { throw Error('Camera failed'); } });
  await h.session.start();
  h.cameras[0].decode(token);
  await tick();
  assert.equal(h.last.result.technical, true);
  assert.equal(h.validations, 0);
  await h.session.start();
  assert.equal(h.last.phase, 'scanning');
  await h.session.dispose();
});

test('unmount during validation does not publish the response', async () => {
  const response = deferred();
  const h = harness(() => response.promise);
  await h.session.start();
  h.cameras[0].decode(token);
  await tick();
  await h.session.dispose();
  const count = h.states.length;
  response.resolve({ success: true, message: 'OK' });
  await tick();
  assert.equal(h.states.length, count);
});

test('tokens support whitespace and URL trailing slash, reject malformed QR', () => {
  assert.equal(tokenModule.parseTicketToken(` ${token} `), token);
  assert.equal(tokenModule.parseTicketToken(`https://example.com/ticket/${token}/?x=1`), token);
  for (const text of ['', 'invalid', 'https://example.com/', `javascript:${token}`]) {
    assert.equal(tokenModule.parseTicketToken(text), null);
  }
});

function serverHarness({ status = 'issued', role = 'scanner', authenticated = true, updateError = false, queryError = false, revokeOnUpdate = false } = {}) {
  const ticket = { id: 'ticket-id', status, guest_name: 'Convidado', events: { title: 'Evento' }, checked_in_at: new Date().toISOString() };
  let updates = 0;
  const client = {
    auth: { getUser: async () => ({ data: { user: authenticated ? { id: 'user-id' } : null } }) },
    from(table) {
      const filters = {};
      let patch;
      const builder = {
        select() { return builder; },
        eq(key, value) { filters[key] = value; return builder; },
        update(value) { patch = value; return builder; },
        async single() { return { data: { role }, error: null }; },
        async maybeSingle() {
          assert.equal(table, 'tickets');
          if (!patch) return { data: { ...ticket }, error: queryError ? Error('Network') : null };
          if (updateError) return { data: null, error: Error('Network') };
          if (revokeOnUpdate) ticket.status = 'revoked';
          if (filters.id !== ticket.id || filters.status !== ticket.status) return { data: null, error: null };
          Object.assign(ticket, patch);
          updates++;
          return { data: { id: ticket.id }, error: null };
        },
      };
      return builder;
    },
  };
  const { validateTicket } = load('src/app/scanner/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/ticket-token': tokenModule,
  });
  return { validateTicket, ticket, get updates() { return updates; } };
}

test('50 simultaneous validations approve a ticket only once', async () => {
  const h = serverHarness();
  const results = await Promise.all(Array.from({ length: 50 }, () => h.validateTicket(token)));
  assert.equal(results.filter((r) => r.success).length, 1);
  assert.equal(h.updates, 1);
  assert.equal(h.ticket.status, 'checked_in');
});

test('revoked, used, pending, unauthorized and unauthenticated tickets never approve', async () => {
  for (const options of [{ status: 'revoked' }, { status: 'checked_in' }, { status: 'pending' }, { role: 'student' }, { authenticated: false }, { revokeOnUpdate: true }]) {
    const h = serverHarness(options);
    assert.equal((await h.validateTicket(token)).success, false);
    assert.equal(h.updates, 0);
  }
});

test('database errors return an unconfirmed result, never a successful check-in', async () => {
  for (const options of [{ updateError: true }, { queryError: true }]) {
    const h = serverHarness(options);
    const result = await h.validateTicket(token);
    assert.equal(result.success, false);
    assert.equal(result.technical, true);
    assert.equal(h.updates, 0);
  }
});
