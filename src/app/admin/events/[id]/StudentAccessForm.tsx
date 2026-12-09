"use client";

import { useRef, useState } from "react";
import { resetStudentPassword } from "./student-access-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";

export function StudentAccessForm({ eventId }: { eventId: string }) {
  const submitting = useRef(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ error?: string; message?: string } | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    submitting.current = true;
    setLoading(true);
    setResult(null);
    try {
      const response = await resetStudentPassword(eventId, data);
      setResult(response);
      if (response.success) form.reset();
    } catch {
      setResult({ error: "A conexão foi interrompida e não foi possível confirmar a alteração. Confira o acesso do aluno antes de tentar novamente." });
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" aria-busy={loading}>
      {result && <Alert role="status" className={result.error ? "border-red-400/30 text-red-300" : "border-green-400/30 text-green-300"}><AlertDescription>{result.error ?? result.message}</AlertDescription></Alert>}
      <fieldset disabled={loading} className="space-y-4">
        <div className="space-y-2"><Label htmlFor="access-email">E-mail do aluno neste evento</Label><Input id="access-email" name="email" type="email" required autoComplete="off" className="h-12" placeholder="aluno@email.com" /></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="access-password">Nova senha</Label><Input id="access-password" name="password" type="password" required minLength={6} maxLength={128} autoComplete="new-password" className="h-12" /></div>
          <div className="space-y-2"><Label htmlFor="access-confirmation">Confirmar nova senha</Label><Input id="access-confirmation" name="confirmation" type="password" required minLength={6} maxLength={128} autoComplete="new-password" className="h-12" /></div>
        </div>
        <p className="text-sm leading-6 text-zinc-400">A senha atual será substituída em todos os eventos do aluno. Use pelo menos 6 caracteres e informe a nova senha ao aluno por um canal privado. A senha não é enviada automaticamente.</p>
        <Button type="submit" disabled={loading} className="h-12 w-full">{loading ? "Redefinindo..." : "Redefinir senha do aluno"}</Button>
      </fieldset>
    </form>
  );
}
