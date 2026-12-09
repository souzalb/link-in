import Link from "next/link";

export default function AuthCodeErrorPage() {
  return <main className="mx-auto max-w-md space-y-4 p-8"><h1 className="text-2xl font-semibold">Link de acesso inválido ou expirado</h1><p>Não foi possível concluir o acesso. Entre com seu e-mail e senha ou solicite ajuda à organização do evento.</p><Link href="/login" className="inline-block rounded-xl bg-primary px-4 py-3 text-primary-foreground">Voltar ao login</Link></main>;
}
