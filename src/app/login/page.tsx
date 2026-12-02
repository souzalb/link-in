import { ArrowUpRight, Check, Ticket } from "lucide-react";
import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  return (
    <main className="min-h-svh grid lg:grid-cols-[1.05fr_1fr]">
      <section className="relative flex flex-col justify-between overflow-hidden border-b border-white/10 bg-[#101e35] px-6 py-8 sm:px-12 lg:min-h-svh lg:border-b-0 lg:border-r lg:p-14 xl:p-20">
        <div aria-hidden="true" className="pointer-events-none absolute -right-48 top-24 size-[650px] rounded-full border border-white/[0.06] before:absolute before:inset-16 before:rounded-full before:border before:border-white/[0.06] after:absolute after:inset-32 after:rounded-full after:border after:border-white/[0.06]" />
        <div className="relative flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-blue-500"><Ticket className="size-6 text-white" aria-hidden="true" /></span><span className="text-2xl font-semibold tracking-tight">link-in<span className="text-blue-400">.</span></span></div>
        <div className="relative max-w-lg pt-6 sm:py-10 lg:py-20">
          <p className="mb-6 hidden sm:flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-blue-300"><span className="size-1.5 rounded-full bg-blue-400" /> Cada momento começa aqui</p>
          <h1 className="text-2xl leading-[1.1] font-semibold tracking-tight sm:text-5xl xl:text-6xl">Grandes momentos.<br /><span className="text-blue-300">Tudo conectado.</span></h1>
          <p className="mt-6 hidden sm:block max-w-sm text-base leading-7 text-slate-300">Do primeiro convite à entrada no evento. Um só lugar para organizar, compartilhar e celebrar.</p>
          <div className="mt-10 hidden max-w-sm rounded-2xl border border-white/10 bg-white/[0.04] p-5 sm:block">
            <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-4"><span className="text-sm font-medium">Sua próxima celebração</span><ArrowUpRight className="size-4 text-blue-300" aria-hidden="true" /></div>
            <ul className="space-y-4 text-sm text-slate-300">{['Convites digitais sempre à mão', 'Seus convidados, em um só lugar', 'Entrada simplificada com QR Code'].map((text) => <li key={text} className="flex items-center gap-3"><span className="flex size-5 items-center justify-center rounded-full bg-blue-400/10"><Check className="size-3 text-blue-300" aria-hidden="true" /></span>{text}</li>)}</ul>
          </div>
        </div>
        <p className="relative hidden text-xs text-slate-400 lg:block">Menos tarefas. Mais motivos para celebrar.</p>
      </section>
      <section aria-label="Acesso à plataforma" className="flex flex-col items-center justify-center bg-background px-6 py-12 sm:px-12 lg:py-20"><LoginForm /><p className="mt-10 text-xs text-slate-500">Link-in · Gestão de eventos e convites</p></section>
    </main>
  );
}
