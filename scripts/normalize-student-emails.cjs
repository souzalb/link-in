// Run with: node --env-file=.env.local scripts/normalize-student-emails.cjs [--apply]
// Default: read-only audit. Outputs counts only, never credentials or student emails.
const { createClient } = require('@supabase/supabase-js');
const normalize = (email) => email.trim().toLowerCase();

async function main() {
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const accounts = new Set();
  for (let page = 1; ; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw Error('Unable to audit accounts');
    data.users.forEach((user) => { if (user.email) accounts.add(normalize(user.email)); });
    if (data.users.length < 200) break;
  }
  const changes = [];
  const allocationKeys = new Set();
  for (const [table, field] of [['allocations', 'student_email'], ['tickets', 'allocated_by']]) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client.from(table).select(`id,event_id,${field}`)
        .order('id').range(offset, offset + 499);
      if (error) throw Error('Unable to audit student records');
      for (const row of data) {
        const value = normalize(row[field]);
        if (table === 'allocations') {
          const key = `${row.event_id}:${value}`;
          if (allocationKeys.has(key)) throw Error('Conflicting allocations found; no changes applied');
          allocationKeys.add(key);
        }
        if (value !== row[field]) {
          if (!accounts.has(value)) throw Error('A non-normalized record has no Auth account; no changes applied');
          changes.push({ table, field, id: row.id, before: row[field], after: value });
        }
      }
      if (data.length < 500) break;
    }
  }
  console.log(JSON.stringify({ mode: process.argv.includes('--apply') ? 'apply' : 'audit',
    allocations: changes.filter((c) => c.table === 'allocations').length,
    tickets: changes.filter((c) => c.table === 'tickets').length }));
  if (!process.argv.includes('--apply')) return;
  let updated = 0;
  for (const change of changes) {
    const { data, error } = await client.from(change.table).update({ [change.field]: change.after })
      .eq('id', change.id).eq(change.field, change.before).select('id').maybeSingle();
    if (error || !data) throw Error(`Update failed or record changed concurrently after ${updated} updates; rerun the audit`);
    updated++;
  }
  console.log(JSON.stringify({ updated }));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
