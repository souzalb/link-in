"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, RefreshCw, Users, Ticket, ScanLine, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { activitySeries, dashboardMetrics, type AdminOverview } from "@/lib/admin/types";

const number = (value: number) => value.toLocaleString("pt-BR");
const colors = ["#60a5fa", "#34d399", "#f87171", "#fbbf24"];
const labels = ["Aguardando entrada", "Entrada realizada", "Cancelados", "Pendentes"];
const selectClass = "h-11 rounded-xl border border-white/10 bg-slate-900 px-3 text-sm text-white [color-scheme:dark]";

export function DashboardClient({ data, loadedAt }: { data: AdminOverview; loadedAt: string }) {
  const [event, setEvent] = useState("");
  const [month, setMonth] = useState("");
  const [days, setDays] = useState(30);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const metrics = useMemo(() => dashboardMetrics(data, event, month), [data, event, month]);
  const activity = useMemo(() => activitySeries(metrics.tickets, days, loadedAt), [metrics.tickets, days, loadedAt]);
  const checkedIn = metrics.statuses[1].count;
  const active = metrics.statuses[0].count + checkedIn;
  const attendance = active ? Math.round(checkedIn / active * 100) : 0;
  const maximum = Math.max(1, ...activity.flatMap((d) => [d.created, d.checkedIn]));
  const plot = (key: "created" | "checkedIn") => activity.map((d, i) => `${48 + i * 650 / Math.max(1, activity.length - 1)},${218 - d[key] / maximum * 180}`).join(" ");
  const byEvent = metrics.events.map((e) => ({ ...e, capacity: e.estimated_graduates * (e.invites_per_student ?? 3),
    allocated: metrics.allocations.filter((a) => a.event_id === e.id).reduce((sum, a) => sum + a.total_quota, 0),
    issued: metrics.tickets.filter((t) => t.event_id === e.id && ["issued", "checked_in"].includes(t.status)).length,
    checked: metrics.tickets.filter((t) => t.event_id === e.id && t.status === "checked_in").length,
  }));
  const maxEvent = Math.max(1, ...byEvent.map((e) => Math.max(e.capacity, e.allocated, e.issued)));


  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">Visão de operação</p><h1 className="text-3xl font-semibold tracking-tight text-white">Dashboard</h1><p className="mt-2 text-sm text-slate-400">Da distribuição dos convites à chegada dos convidados.</p></div>
        <div className="flex gap-2"><Button variant="outline" disabled={pending} onClick={() => startTransition(() => router.refresh())} className="h-11"><RefreshCw className={pending ? "animate-spin" : ""} />{pending ? "Atualizando..." : "Atualizar"}</Button><Link href="/admin/students" className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white">Gerenciar alunos<ArrowUpRight className="size-4" /></Link></div>
      </header>
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-white/10 bg-card p-4">
        <label className="flex min-w-52 flex-1 flex-col gap-2 text-xs text-slate-400">Evento<select value={event} onChange={(e) => setEvent(e.target.value)} className={selectClass}><option value="">Todos os eventos</option>{data.events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select></label>
        <label className="flex flex-col gap-2 text-xs text-slate-400">Mês do evento<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={selectClass} /></label>
        <Button variant="ghost" onClick={() => { setEvent(""); setMonth(""); }} className="h-11">Limpar filtros</Button>
        <p className="ml-auto text-xs text-slate-500">Atualizado às {new Date(loadedAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { title: "Alunos vinculados", value: number(metrics.students), detail: "Contagem única de alunos ativos", icon: Users },
          { title: "Convites disponíveis", value: number(metrics.available), detail: `${number(metrics.allocated)} de ${number(metrics.capacity)} comprometidos`, icon: Ticket },
          { title: "Ingressos válidos", value: number(active), detail: "Emitidos e entradas já realizadas", icon: CalendarDays },
          { title: "Entradas realizadas", value: number(checkedIn), detail: `${attendance}% dos ingressos válidos`, icon: ScanLine },
        ].map((item) => <Card key={item.title} className="gap-3 rounded-2xl border-white/10 p-5"><div className="flex items-center justify-between text-sm text-slate-400">{item.title}<item.icon className="size-5 text-blue-400" /></div><p className="text-3xl font-semibold tabular-nums text-white">{item.value}</p><p className="text-xs text-slate-500">{item.detail}</p></Card>)}
      </div>
      {metrics.events.length === 0 && <p role="status" className="rounded-xl border border-white/10 p-6 text-slate-400">Nenhum evento corresponde aos filtros selecionados.</p>}
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card className="gap-5 rounded-2xl border-white/10 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold text-white">Atividade diária</h2><p className="mt-1 text-xs text-slate-400">Criação de ingressos e check-ins por dia, no horário de Brasília.</p></div><select aria-label="Período da atividade diária" className={selectClass} value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option><option value={90}>Últimos 90 dias</option></select></div>
          <div className="flex gap-5 text-xs text-slate-300"><span><span className="mr-2 inline-block size-2 rounded-full bg-blue-400" />Ingressos criados</span><span><span className="mr-2 inline-block size-2 rounded-full bg-emerald-400" />Check-ins</span></div>
          <svg role="img" aria-label={`Atividade nos últimos ${days} dias`} viewBox="0 0 730 258" className="w-full overflow-visible">
            {[0, 0.5, 1].map((ratio) => <g key={ratio}><line x1="48" x2="698" y1={218 - ratio * 180} y2={218 - ratio * 180} stroke="#263449" strokeDasharray="4 4" /><text x="36" y={222 - ratio * 180} fill="#94a3b8" fontSize="12" textAnchor="end">{number(Math.round(maximum * ratio))}</text></g>)}
            <polyline points={plot("created")} fill="none" stroke={colors[0]} strokeWidth="2.5" strokeLinejoin="round" /><polyline points={plot("checkedIn")} fill="none" stroke={colors[1]} strokeWidth="2.5" strokeLinejoin="round" />
            {activity.map((d, i) => <g key={d.day}><circle cx={48 + i * 650 / Math.max(1, activity.length - 1)} cy={218 - d.created / maximum * 180} r="3" fill={colors[0]}><title>{`${d.day}: ${d.created} criados, ${d.checkedIn} check-ins`}</title></circle>{[0, Math.floor(activity.length / 2), activity.length - 1].includes(i) && <text x={48 + i * 650 / Math.max(1, activity.length - 1)} y="246" textAnchor="middle" fill="#94a3b8" fontSize="12">{d.day.slice(8)}/{d.day.slice(5, 7)}</text>}</g>)}
          </svg>
          {!activity.some((d) => d.created || d.checkedIn) && <p className="text-center text-sm text-slate-500">Sem atividade neste período. Escolha um período maior para consultar o histórico.</p>}
          <details className="text-xs text-slate-400"><summary className="cursor-pointer">Ver valores por dia</summary><div className="mt-3 max-h-56 overflow-auto"><table className="w-full text-left"><thead><tr><th>Dia</th><th>Criados</th><th>Check-ins</th></tr></thead><tbody>{activity.map((d) => <tr key={d.day}><td>{d.day.split("-").reverse().join("/")}</td><td>{d.created}</td><td>{d.checkedIn}</td></tr>)}</tbody></table></div></details>
        </Card>
        <Card className="gap-4 rounded-2xl border-white/10 p-6">
          <div><h2 className="font-semibold text-white">Situação dos ingressos</h2><p className="mt-1 text-xs text-slate-400">Todos os registros dos eventos selecionados.</p></div>
          <svg role="img" aria-label={`Situação de ${metrics.tickets.length} ingressos`} viewBox="0 0 240 210" className="mx-auto w-full max-w-60">
            <circle cx="120" cy="105" r="74" fill="none" stroke="#243047" strokeWidth="24" />
            {metrics.statuses.map((s, i) => { const length = metrics.tickets.length ? s.count / metrics.tickets.length * 465 : 0; const offset = metrics.tickets.length ? metrics.statuses.slice(0, i).reduce((sum, item) => sum + item.count, 0) / metrics.tickets.length * 465 : 0; return <circle key={s.status} cx="120" cy="105" r="74" fill="none" stroke={colors[i]} strokeWidth="24" strokeDasharray={`${length} ${465 - length}`} strokeDashoffset={-offset} transform="rotate(-90 120 105)"><title>{`${labels[i]}: ${s.count}`}</title></circle>; })}
            <text x="120" y="104" textAnchor="middle" fill="white" fontSize="28" fontWeight="600">{number(metrics.tickets.length)}</text><text x="120" y="125" textAnchor="middle" fill="#94a3b8" fontSize="12">ingressos</text>
          </svg>
          <ul className="space-y-3 text-sm">{metrics.statuses.map((s, i) => <li key={s.status} className="flex items-center justify-between"><span className="text-slate-400"><span className="mr-2 inline-block size-2 rounded-full" style={{ background: colors[i] }} />{labels[i]}</span><strong className="tabular-nums text-white">{number(s.count)}</strong></li>)}</ul>
        </Card>
      </div>
      <Card className="rounded-2xl border-white/10 p-5 sm:p-6">
        <div><h2 className="font-semibold text-white">Distribuição e presença por evento</h2><p className="mt-1 text-xs text-slate-400">Compare a capacidade do evento com as cotas distribuídas e os ingressos válidos. Entradas históricas permanecem contabilizadas.</p></div>
        <div className="flex flex-wrap gap-4 text-xs text-slate-400"><span>■ Capacidade</span><span className="text-blue-400">■ Cotas</span><span className="text-violet-400">■ Válidos</span><span className="text-emerald-400">■ Check-ins</span></div>
        <div className="max-h-[540px] space-y-7 overflow-y-auto pr-2">
          {byEvent.map((e) => <div key={e.id}><div className="mb-2 flex items-center justify-between gap-4 text-sm"><Link href={`/admin/events/${e.id}`} className="truncate text-white hover:underline">{e.title}</Link><span className="shrink-0 text-xs text-slate-500">Capacidade: {number(e.capacity)}</span></div><svg role="img" aria-label={`${e.title}: ${e.allocated} cotas, ${e.issued} válidos, ${e.checked} check-ins`} viewBox="0 0 760 66" className="w-full"><rect width={e.capacity / maxEvent * 700} height="62" rx="5" fill="#243047" />{[{ value: e.allocated, color: '#60a5fa', y: 3 }, { value: e.issued, color: '#a78bfa', y: 23 }, { value: e.checked, color: '#34d399', y: 43 }].map((bar) => <g key={bar.y}><rect y={bar.y} width={bar.value / maxEvent * 700} height="16" rx="3" fill={bar.color} /><text x={bar.value / maxEvent * 700 + 7} y={bar.y + 12} fill="#e2e8f0" fontSize="12">{number(bar.value)}</text></g>)}</svg></div>)}
        </div>
      </Card>
    </div>
  );
}
