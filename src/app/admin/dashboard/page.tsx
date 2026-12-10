import { loadOverview } from "@/lib/admin/data";
import { DashboardClient } from "./DashboardClient";

export default async function AdminDashboardPage() {
  const data = await loadOverview().catch(() => null);
  if (!data) {
    return <div role="alert" className="rounded-2xl border border-red-400/20 bg-red-400/10 p-6">Não foi possível carregar o dashboard completo. Atualize a página para tentar novamente.</div>;
  }
  return <DashboardClient data={data} loadedAt={new Date().toISOString()} />;
}
