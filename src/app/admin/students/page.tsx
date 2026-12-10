import { loadOverview, loadStudentAccounts } from "@/lib/admin/data";
import { StudentsClient } from "./StudentsClient";

export default async function StudentsPage() {
  const result = await Promise.all([loadOverview(), loadStudentAccounts()]).catch(() => null);
  if (!result) {
    return <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 p-6">Não foi possível carregar a lista completa de alunos. Atualize a página para tentar novamente.</p>;
  }
  return <StudentsClient data={result[0]} accounts={result[1]} />;
}
