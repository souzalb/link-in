import "server-only";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import type { AdminOverview, AllocationSummary, EventSummary, StudentAccount, TicketSummary } from "./types";

export async function requireAdmin() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new Error("Entre novamente para continuar.");
  const { data: role, error: roleError } = await client.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
  if (roleError || !["admin", "super_admin"].includes(role?.role ?? "")) throw new Error("Acesso restrito aos organizadores.");
  return client;
}

export async function loadOverview(): Promise<AdminOverview> {
  const client = await requireAdmin();
  async function rows<T>(table: string, fields: string): Promise<T[]> {
    const all: T[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client.from(table).select(fields).order("id").range(offset, offset + 499);
      if (error || !data) throw new Error("Não foi possível carregar os dados completos. Tente novamente.");
      all.push(...data as unknown as T[]);
      if (data.length < 500) return all;
    }
  }
  const [events, allocations, tickets] = await Promise.all([
    rows<EventSummary>("events", "id,title,date,estimated_graduates,invites_per_student"),
    // '*' keeps this read compatible until the archival migration is installed.
    rows<AllocationSummary>("allocations", "*"),
    rows<TicketSummary>("tickets", "id,event_id,allocated_by,status,created_at,checked_in_at"),
  ]);
  return { events: events.sort((a, b) => a.date.localeCompare(b.date)), allocations, tickets };
}

export async function loadStudentAccounts(): Promise<StudentAccount[]> {
  await requireAdmin();
  const admin = createAdminClient();
  const protectedIds = new Set<string>();
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await admin.from("user_roles").select("user_id,role").neq("role", "student").order("user_id").range(offset, offset + 499);
    if (error || !data) throw new Error("Não foi possível conferir os perfis das contas.");
    data.forEach((r) => protectedIds.add(r.user_id));
    if (data.length < 500) break;
  }
  const accounts: StudentAccount[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error("Não foi possível carregar todas as contas.");
    accounts.push(...data.users.filter((u) => u.email).map((u) => ({ id: u.id, email: u.email!, name: typeof u.user_metadata?.name === "string" ? u.user_metadata.name : "", created_at: u.created_at, protected: protectedIds.has(u.id) })));
    if (data.users.length < 200) return accounts;
  }
}
