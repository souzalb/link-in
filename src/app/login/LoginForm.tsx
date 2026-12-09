"use client";

import { useRef, useState } from "react";
import { login } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ArrowRight, Eye, EyeOff, LockKeyhole, User, ShieldCheck, Loader2 } from "lucide-react";

export function LoginForm() {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [role, setRole] = useState<"student" | "admin">("student");
  const [showPassword, setShowPassword] = useState(false);
  const submitting = useRef(false);

  const handleSubmit = async (formData: FormData) => {
    if (submitting.current) return;
    submitting.current = true;
    setLoading(true);
    setError(null);
    try {
      const result = await login(formData);
      if (result?.error) setError(result.error);
    } catch {
      setError("Não foi possível concluir o login. Confira a conexão e tente novamente.");
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-[400px]">
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">Seu acesso ao Link-in</p>
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Boas-vindas de volta.</h2>
      <p className="mt-3 text-sm leading-6 text-slate-400">Escolha seu perfil e entre para continuar.</p>
      <div role="group" aria-label="Perfil de acesso" className="my-8 grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-slate-900 p-1">
        {([{ value: "student", label: "Sou aluno", icon: User }, { value: "admin", label: "Organizador", icon: ShieldCheck }] as const).map((item) => (
          <button key={item.value} type="button" aria-pressed={role === item.value} disabled={loading} onClick={() => { setRole(item.value); setError(null); }} className={`flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 disabled:opacity-50 ${role === item.value ? "bg-slate-700 text-white shadow-sm" : "text-slate-400 hover:text-white"}`}><item.icon className="size-4" aria-hidden="true" />{item.label}</button>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); handleSubmit(new FormData(e.currentTarget)); }} className="space-y-5" aria-busy={loading}>
        {error && <Alert variant="destructive" className="border-red-400/20 bg-red-400/10 text-red-300"><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="space-y-2"><Label htmlFor="email" className="text-sm text-slate-200">E-mail</Label><Input id="email" name="email" type="email" autoComplete="username" placeholder="seu@email.com" required disabled={loading} className="h-12 rounded-xl border-slate-700 bg-slate-900/70 px-4 text-white placeholder:text-slate-500" /></div>
        <div className="space-y-2">
          <Label htmlFor="password" className="text-sm text-slate-200">Senha</Label>
          <div className="relative"><Input id="password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" aria-describedby={role === "student" ? "password-hint" : undefined} required disabled={loading} placeholder="Digite sua senha" className="h-12 rounded-xl border-slate-700 bg-slate-900/70 pl-4 pr-12 text-white placeholder:text-slate-500" /><button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"} aria-pressed={showPassword} className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-slate-400 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-400">{showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button></div>
          {role === "student" && <p id="password-hint" className="text-xs leading-5 text-slate-400">No primeiro acesso, use os 6 primeiros dígitos do CPF. Se a organização redefiniu sua senha, use a nova senha recebida.</p>}
        </div>
        <Button className="mt-2 h-12 w-full gap-2 rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-500" type="submit" disabled={loading}>{loading ? <><Loader2 className="size-4 animate-spin" />Entrando...</> : <>Entrar na plataforma<ArrowRight className="size-4" aria-hidden="true" /></>}</Button>
      </form>
      <div className="mt-8 flex items-start gap-3 border-t border-white/10 pt-6 text-xs leading-5 text-slate-400"><LockKeyhole className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden="true" /><p>{role === "student" ? "Não consegue acessar? Entre em contato com a organização do seu evento." : "Acesso exclusivo para organizadores cadastrados na plataforma."}</p></div>
    </div>
  );
}
