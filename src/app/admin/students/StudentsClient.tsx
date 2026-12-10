"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Download, KeyRound, Plus, RefreshCw, Search, SlidersHorizontal, Trash2, Users, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { SingleAllocationForm } from "../events/[id]/SingleAllocationForm";
import { deleteStudentAccount, resetManagedStudentPassword, setStudentQuota } from "./actions";
import { canonicalEmail, localDay, studentRows, type AdminOverview, type StudentAccount, type EventSummary } from "@/lib/admin/types";

type Student = ReturnType<typeof studentRows>[number];
type Mode = "details" | "password" | "quota" | "delete";
const selectClass = "h-11 w-full rounded-xl border border-white/10 bg-slate-900 px-3 text-sm text-white [color-scheme:dark]";
const numeric = (value: number) => value.toLocaleString("pt-BR");

function counts(student: Student, event = "", month = "", events: EventSummary[] = []) {
  const matches = (id: string) => (!event || id === event) && (!month || events.some((e) => e.id === id && localDay(e.date).startsWith(month)));
  const allocations = student.allocations.filter((a) => matches(a.event_id));
  const tickets = student.tickets.filter((t) => matches(t.event_id));
  return {
    total: allocations.reduce((sum, a) => sum + a.total_quota, 0),
    used: allocations.reduce((sum, a) => sum + a.used_quota, 0),
    checked: tickets.filter((t) => t.status === "checked_in").length,
    cancellable: tickets.filter((t) => ["issued", "pending"].includes(t.status)).length,
  };
}

export function StudentsClient({ data, accounts }: { data: AdminOverview; accounts: StudentAccount[] }) {
  const router = useRouter();
  const [refreshing, refreshTransition] = useTransition();
  const [search, setSearch] = useState("");
  const [event, setEvent] = useState("");
  const [month, setMonth] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Student | null>(null);
  const [mode, setMode] = useState<Mode>("details");
  const [newOpen, setNewOpen] = useState(false);
  const [newEvent, setNewEvent] = useState("");
  const [quotaEvent, setQuotaEvent] = useState("");
  const [quota, setQuota] = useState(0);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [feedback, setFeedback] = useState<{ error?: string; message?: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const rows = useMemo(() => studentRows(data, accounts), [data, accounts]);
  const filtered = useMemo(() => rows.filter((row) => {
    const query = search.trim().toLowerCase();
    if (query && !`${row.email} ${row.account?.name ?? ""}`.toLowerCase().includes(query)) return false;
    if (event && !row.allocations.some((a) => a.event_id === event)) return false;
    if (month && !row.allocations.some((a) => (!event || a.event_id === event) && data.events.some((e) => e.id === a.event_id && localDay(e.date).startsWith(month)))) return false;
    const c = counts(row, event, month, data.events);
    return !status || (status === "available" && c.total > c.used) || (status === "zero" && c.total === 0) || (status === "full" && c.total > 0 && c.used >= c.total) || (status === "missing" && !row.account);
  }), [rows, data.events, search, event, month, status]);
  const pages = Math.max(1, Math.ceil(filtered.length / 25));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * 25, currentPage * 25);
  const totals = filtered.reduce((sum, row) => { const c = counts(row, event, month, data.events); return { total: sum.total + c.total, used: sum.used + c.used }; }, { total: 0, used: 0 });
  const eventTitle = (id: string) => data.events.find((e) => e.id === id)?.title ?? "Evento indisponível";

  function open(row: Student, nextMode: Mode) {
    setSelected(row); setMode(nextMode); setModalError(null); setConfirmation("");
    const first = row.allocations.find((a) => a.event_id === event) ?? row.allocations[0];
    setQuotaEvent(first?.event_id ?? "");
    setQuota(row.allocations.filter((a) => a.event_id === first?.event_id).reduce((sum, a) => sum + a.total_quota, 0));
  }
  async function perform(work: () => Promise<{ error?: string; message?: string; success?: boolean }>) {
    if (running.current) return;
    running.current = true; setBusy(true); setModalError(null);
    try {
      const result = await work();
      if (result.error) setModalError(result.error);
      else { setFeedback({ message: result.message ?? "Alteração concluída." }); setSelected(null); router.refresh(); }
    } catch { setModalError("Não foi possível confirmar a operação. Atualize a lista e confira o resultado antes de tentar novamente."); }
    finally { running.current = false; setBusy(false); }
  }
  function exportCsv() {
    const cell = (value: string | number) => `"${String(value).replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`;
    const csv = [["Aluno", "E-mail", "Eventos", "Cota total", "Cota utilizada", "Entradas", "Conta"] as (string | number)[], ...filtered.map((row) => {
      const c = counts(row, event, month, data.events);
      return [row.account?.name ?? "", row.email, [...new Set(row.allocations.filter((a) => (!event || a.event_id === event) && (!month || data.events.some((e) => e.id === a.event_id && localDay(e.date).startsWith(month)))).map((a) => eventTitle(a.event_id)))].join(" | "), c.total, c.used, c.checked, row.account ? "Cadastrada" : "Ausente"];
    })].map((row) => row.map(cell).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "alunos.csv"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-4"><div><p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">Gestão de participantes</p><h1 className="text-3xl font-semibold text-white">Alunos</h1><p className="mt-2 text-sm text-slate-400">Contas, convites e acesso de cada aluno em um só lugar.</p></div><div className="flex gap-2"><Button variant="outline" onClick={() => refreshTransition(() => router.refresh())} disabled={refreshing} className="h-11"><RefreshCw className={refreshing ? "animate-spin" : ""} />Atualizar</Button><Button className="h-11" onClick={() => { setNewEvent(event); setNewOpen(true); }}><Plus />Cadastrar aluno</Button></div></header>
      {feedback && <p role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 p-4 text-sm text-emerald-300">{feedback.message}</p>}
      <div className="grid gap-4 sm:grid-cols-3">{[{ label: "Alunos no filtro", value: filtered.length }, { label: "Cotas atribuídas", value: totals.total }, { label: "Convites por emitir", value: Math.max(0, totals.total - totals.used) }].map((m) => <Card key={m.label} className="gap-2 rounded-2xl border-white/10 p-5"><p className="text-sm text-slate-400">{m.label}</p><p className="text-3xl font-semibold tabular-nums text-white">{numeric(m.value)}</p></Card>)}</div>
      <Card className="gap-0 overflow-hidden rounded-2xl border-white/10 p-0">
        <div className="space-y-4 border-b border-white/10 p-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="space-y-2 text-xs text-slate-400"><span>Nome ou e-mail</span><span className="relative block"><Search className="absolute left-3 top-3.5 size-4" /><Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Buscar aluno..." className="h-11 pl-9" /></span></label>
            <label className="space-y-2 text-xs text-slate-400"><span>Evento</span><select value={event} onChange={(e) => { setEvent(e.target.value); setPage(1); }} className={selectClass}><option value="">Todos os eventos</option>{data.events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select></label>
            <label className="space-y-2 text-xs text-slate-400"><span>Mês do evento</span><input type="month" value={month} onChange={(e) => { setMonth(e.target.value); setPage(1); }} className={selectClass} /></label>
            <label className="space-y-2 text-xs text-slate-400"><span>Situação</span><select className={selectClass} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Todas as situações</option><option value="available">Com convites disponíveis</option><option value="full">Cota totalmente utilizada</option><option value="zero">Sem cota</option><option value="missing">Sem conta de acesso</option></select></label>
          </div>
          <div className="flex items-center justify-between"><Button variant="ghost" onClick={() => { setSearch(""); setEvent(""); setMonth(""); setStatus(""); setPage(1); }}>Limpar filtros</Button><Button variant="outline" onClick={exportCsv} disabled={!filtered.length}><Download />Exportar lista filtrada</Button></div>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left text-sm"><thead className="bg-white/[0.03] text-xs text-slate-400"><tr><th className="px-5 py-4">ALUNO</th><th className="px-5 py-4">EVENTOS</th><th className="px-5 py-4">COTA UTILIZADA</th><th className="px-5 py-4">ACESSO</th><th className="px-5 py-4 text-right">AÇÕES</th></tr></thead><tbody className="divide-y divide-white/5">
          {!visible.length && <tr><td colSpan={5} className="p-12 text-center text-slate-400"><Users className="mx-auto mb-3 size-8 text-slate-600" />Nenhum aluno corresponde aos filtros.</td></tr>}
          {visible.map((row) => { const c = counts(row, event, month, data.events); const ids = [...new Set(row.allocations.map((a) => a.event_id))]; return <tr key={row.email} className="hover:bg-white/[0.025]"><td className="px-5 py-4"><button className="text-left focus-visible:outline-2 focus-visible:outline-blue-400" onClick={() => open(row, "details")}><span className="block font-medium text-white">{row.account?.name || row.email.split("@")[0]}</span><span className="mt-1 block text-xs text-slate-400">{row.email}</span></button></td><td className="max-w-60 px-5 py-4 text-xs text-slate-400"><span className="block truncate">{event ? eventTitle(event) : ids.length ? eventTitle(ids[0]) : "Sem evento"}</span>{!event && ids.length > 1 && <span className="mt-1 block text-blue-300">+ {ids.length - 1} evento(s)</span>}</td><td className="px-5 py-4"><span className="tabular-nums text-white">{c.used} <span className="text-slate-500">/ {c.total}</span></span><div className="mt-2 h-1 w-24 overflow-hidden rounded bg-slate-800"><div className="h-full rounded bg-blue-400" style={{ width: `${c.total ? Math.min(100, c.used / c.total * 100) : 0}%` }} /></div></td><td className="px-5 py-4"><span className={`rounded-full px-2.5 py-1 text-xs ${row.account?.protected ? "bg-amber-400/10 text-amber-300" : row.account ? "bg-emerald-400/10 text-emerald-300" : "bg-amber-400/10 text-amber-300"}`}>{row.account?.protected ? "Administrativo" : row.account ? "Cadastrado" : "Conta ausente"}</span></td><td className="px-5 py-4"><div className="flex justify-end gap-1"><Button variant="ghost" size="icon" title="Redefinir senha" aria-label={`Redefinir senha de ${row.email}`} disabled={row.account?.protected} onClick={() => open(row, "password")}><KeyRound /></Button><Button variant="ghost" size="icon" title="Ajustar cotas" aria-label={`Ajustar cotas de ${row.email}`} disabled={!ids.length || row.account?.protected} onClick={() => open(row, "quota")}><SlidersHorizontal /></Button><Button variant="ghost" size="icon" title="Excluir conta e remover de todos os eventos" aria-label={`Excluir ${row.email}`} className="text-red-400 hover:bg-red-400/10 hover:text-red-300" disabled={row.account?.protected} onClick={() => open(row, "delete")}><Trash2 /></Button></div></td></tr>; })}
        </tbody></table></div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 p-4 text-xs text-slate-400"><span>{filtered.length ? (currentPage - 1) * 25 + 1 : 0}–{Math.min(currentPage * 25, filtered.length)} de {filtered.length} alunos</span><div className="flex items-center gap-3"><Button variant="outline" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Anterior</Button><span>{currentPage} / {pages}</span><Button variant="outline" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Próxima</Button></div></footer>
      </Card>

      <Dialog open={newOpen} onOpenChange={setNewOpen}><DialogContent className="max-h-[90svh] max-w-lg overflow-y-auto border-white/10 bg-card p-6"><DialogHeader><DialogTitle>Cadastrar aluno e distribuir convites</DialogTitle><DialogDescription>Contas existentes mantêm a senha atual. Para contas novas, informe os 6 primeiros dígitos do CPF.</DialogDescription></DialogHeader><label className="space-y-2 text-sm"><span>Evento</span><select className={selectClass} value={newEvent} onChange={(e) => setNewEvent(e.target.value)}><option value="">Selecione o evento</option>{data.events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select></label>{newEvent && <SingleAllocationForm key={newEvent} eventId={newEvent} onSuccess={() => { setNewOpen(false); setFeedback({ message: "Aluno cadastrado e convites distribuídos." }); router.refresh(); }} />}</DialogContent></Dialog>

      <Dialog open={!!selected} onOpenChange={(open) => { if (!open && !busy) setSelected(null); }}><DialogContent className="max-h-[90svh] max-w-lg overflow-y-auto border-white/10 bg-card p-6">
        <DialogHeader><DialogTitle>{mode === "password" ? "Redefinir senha" : mode === "quota" ? "Ajustar cotas" : mode === "delete" ? "Excluir aluno de todo o sistema" : "Detalhes do aluno"}</DialogTitle><DialogDescription className="break-all">{selected?.email}</DialogDescription></DialogHeader>
        {modalError && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300">{modalError}</p>}
        {selected && mode === "details" && <div className="space-y-4"><p className="text-sm text-slate-400">{selected.account?.name || "Nome não informado"} · {selected.account ? "Conta cadastrada" : "Conta de acesso ausente"}</p>{[...new Set(selected.allocations.map((a) => a.event_id))].map((id) => { const c = counts(selected, id); return <div key={id} className="rounded-xl border border-white/10 p-4"><Link href={`/admin/events/${id}`} className="flex items-center justify-between text-sm font-medium text-blue-300">{eventTitle(id)}<ArrowUpRight className="size-4" /></Link><p className="mt-3 text-sm text-slate-400">{c.used} de {c.total} cotas utilizadas · {c.checked} entradas realizadas</p></div>; })}<Button className="w-full" disabled={selected.account?.protected} onClick={() => setMode("password")}><KeyRound />Redefinir senha</Button></div>}
        {selected && mode === "password" && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const form = new FormData(e.currentTarget); void perform(() => resetManagedStudentPassword(selected.email, selected.account?.id ?? null, String(form.get("password")), String(form.get("confirmation")))); }}><p className="text-sm leading-6 text-slate-400">Esta senha substitui a atual em todos os eventos. Informe-a ao aluno por um canal privado; ela não será enviada automaticamente.</p><div className="space-y-2"><Label htmlFor="student-password">Nova senha</Label><Input id="student-password" name="password" type="password" autoComplete="new-password" minLength={6} maxLength={128} required disabled={busy} className="h-12" /></div><div className="space-y-2"><Label htmlFor="student-confirmation">Confirmar senha</Label><Input id="student-confirmation" name="confirmation" type="password" autoComplete="new-password" minLength={6} maxLength={128} required disabled={busy} className="h-12" /></div><Button type="submit" disabled={busy} className="h-12 w-full">{busy ? "Redefinindo..." : "Redefinir senha"}</Button></form>}
        {selected && mode === "quota" && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void perform(() => setStudentQuota(quotaEvent, selected.email, quota)); }}><label className="space-y-2 text-sm"><span>Evento</span><select disabled={busy} value={quotaEvent} className={selectClass} onChange={(e) => { setQuotaEvent(e.target.value); setQuota(counts(selected, e.target.value).total); }}>{[...new Set(selected.allocations.map((a) => a.event_id))].map((id) => <option key={id} value={id}>{eventTitle(id)}</option>)}</select></label><div className="space-y-2"><Label htmlFor="quota-total">Nova cota total</Label><Input id="quota-total" type="number" min={counts(selected, quotaEvent).used} step={1} required value={Number.isNaN(quota) ? "" : quota} onChange={(e) => setQuota(e.target.valueAsNumber)} disabled={busy} className="h-12" /></div><p className="text-xs leading-5 text-slate-400">Informe o total desejado, não a quantidade a adicionar. Reduzir a cota devolve o saldo ao evento. Ingressos já emitidos ou utilizados não podem ser retirados por este ajuste.</p><Button type="submit" disabled={busy || !Number.isSafeInteger(quota)} className="h-12 w-full">{busy ? "Salvando..." : "Salvar cota"}</Button></form>}
        {selected && mode === "delete" && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void perform(() => deleteStudentAccount(selected.email, selected.account?.id ?? null, confirmation)); }}><div className="space-y-3 rounded-xl border border-red-400/20 bg-red-400/5 p-4 text-sm leading-6 text-slate-300"><p>A conta será excluída e o aluno será removido de <strong>todos os eventos</strong>, mesmo com um evento filtrado na lista.</p><p><strong>{counts(selected).cancellable}</strong> ingresso(s) ainda não utilizado(s) serão cancelados. Aproximadamente <strong>{Math.max(0, counts(selected).total - counts(selected).checked)}</strong> convite(s) voltarão aos eventos; o total será conferido na exclusão.</p><p><strong>{counts(selected).checked}</strong> entrada(s) já realizada(s) permanecerão no histórico e continuarão ocupando capacidade. Esta ação não pode ser desfeita.</p></div><div className="space-y-2"><Label htmlFor="delete-email">Digite o e-mail do aluno para confirmar</Label><Input id="delete-email" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} autoComplete="off" disabled={busy} required /></div><div className="flex gap-3"><Button type="button" variant="outline" disabled={busy} onClick={() => setSelected(null)} className="flex-1">Cancelar</Button><Button type="submit" disabled={busy || canonicalEmail(confirmation) !== selected.email} className="flex-1 bg-red-600 text-white hover:bg-red-500">{busy ? "Excluindo..." : "Excluir conta"}</Button></div></form>}
      </DialogContent></Dialog>
    </div>
  );
}
