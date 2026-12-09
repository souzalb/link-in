import { getOrganizers } from "./actions";
import { OrganizersClient } from "./OrganizersClient";

export default async function OrganizersPage() {
  const { organizers, callerRole, error } = await getOrganizers();
  if (error || !callerRole) {
    return (
      <section className="max-w-4xl space-y-4">
        <h1 className="text-3xl font-bold text-white">Organizadores</h1>
        <p role="alert" className="rounded-xl border border-amber-400/20 bg-amber-400/10 p-4 text-amber-200">{error ?? "Não foi possível autorizar o acesso."}</p>
        <a href="/admin/organizers" className="inline-block rounded-xl border border-white/20 px-4 py-3 text-white hover:bg-white/10">Tentar novamente</a>
      </section>
    );
  }
  return <OrganizersClient organizers={organizers} callerRole={callerRole} />;
}
