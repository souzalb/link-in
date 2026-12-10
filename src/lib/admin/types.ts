export type EventSummary = {
  id: string; title: string; date: string; estimated_graduates: number; invites_per_student: number;
};
export type AllocationSummary = {
  id: string; event_id: string; student_email: string; total_quota: number; used_quota: number;
  created_at: string; archived_at?: string | null;
};
export type TicketSummary = {
  id: string; event_id: string; allocated_by: string; status: string; created_at: string; checked_in_at: string | null;
};
export type StudentAccount = { id: string; email: string; name: string; created_at: string; protected: boolean };
export type AdminOverview = { events: EventSummary[]; allocations: AllocationSummary[]; tickets: TicketSummary[] };

export function canonicalEmail(email: string) { return email.trim().toLowerCase(); }
export function localDay(value: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  return `${parts.find((p) => p.type === "year")?.value}-${parts.find((p) => p.type === "month")?.value}-${parts.find((p) => p.type === "day")?.value}`;
}

export function dashboardMetrics(data: AdminOverview, eventId = "", month = "") {
  const events = data.events.filter((e) => (!eventId || e.id === eventId) && (!month || localDay(e.date).startsWith(month)));
  const ids = new Set(events.map((e) => e.id));
  const allocations = data.allocations.filter((a) => ids.has(a.event_id));
  const tickets = data.tickets.filter((t) => ids.has(t.event_id));
  const students = new Set(allocations.filter((a) => !a.archived_at).map((a) => canonicalEmail(a.student_email))).size;
  const capacity = events.reduce((sum, e) => sum + e.estimated_graduates * (e.invites_per_student ?? 3), 0);
  const allocated = allocations.reduce((sum, a) => sum + a.total_quota, 0);
  const statuses = ["issued", "checked_in", "revoked", "pending"].map((status) => ({ status, count: tickets.filter((t) => t.status === status).length }));
  return { events, allocations, tickets, students, capacity, allocated, available: Math.max(0, capacity - allocated), statuses };
}

export function activitySeries(tickets: TicketSummary[], days: number, now: string) {
  const end = new Date(`${localDay(now)}T12:00:00Z`);
  const counts = new Map<string, { day: string; created: number; checkedIn: number }>();
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(end); date.setUTCDate(date.getUTCDate() - i);
    const day = date.toISOString().slice(0, 10);
    counts.set(day, { day, created: 0, checkedIn: 0 });
  }
  for (const ticket of tickets) {
    const created = counts.get(localDay(ticket.created_at));
    if (created) created.created++;
    if (ticket.checked_in_at) {
      const checked = counts.get(localDay(ticket.checked_in_at));
      if (checked) checked.checkedIn++;
    }
  }
  return [...counts.values()];
}

export function studentRows(data: AdminOverview, accounts: StudentAccount[]) {
  const rows = new Map<string, { email: string; account: StudentAccount | null; allocations: AllocationSummary[]; tickets: TicketSummary[] }>();
  for (const account of accounts) {
    if (!account.protected) rows.set(canonicalEmail(account.email), { email: canonicalEmail(account.email), account, allocations: [], tickets: [] });
  }
  for (const allocation of data.allocations.filter((a) => !a.archived_at)) {
    const email = canonicalEmail(allocation.student_email);
    if (!rows.has(email)) rows.set(email, { email, account: accounts.find((a) => canonicalEmail(a.email) === email) ?? null, allocations: [], tickets: [] });
    rows.get(email)!.allocations.push(allocation);
  }
  for (const ticket of data.tickets) rows.get(canonicalEmail(ticket.allocated_by))?.tickets.push(ticket);
  return [...rows.values()].sort((a, b) => (a.account?.name || a.email).localeCompare(b.account?.name || b.email, "pt-BR"));
}
