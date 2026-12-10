"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/data";
import { createAdminClient } from "@/utils/supabase/admin";
import { authErrorMessage, isValidEmail, normalizeEmail } from "@/lib/auth/credentials";
import { verifyStudentAccount } from "@/lib/auth/student-accounts";
import { resetStudentPassword } from "../events/[id]/student-access-actions";

function refreshManagement() {
  revalidatePath("/admin/students");
  revalidatePath("/admin/dashboard");
  revalidatePath("/admin/events", "layout");
  revalidatePath("/student");
}

function operationError(error: { code?: string; message: string }) {
  if (error.code === "PGRST202" || error.code === "42883") return "Esta operação ainda não está disponível. Conclua a atualização do banco para ativá-la.";
  if (error.code === "P0001" || error.code === "42501") return error.message;
  if (error.code === "23503") return "A conta possui registros vinculados que impedem a exclusão. Nenhuma alteração foi aplicada.";
  return "Não foi possível concluir a operação. Atualize a lista e tente novamente.";
}

export async function deleteStudentAccount(email: string, userId: string | null, confirmation: string) {
  email = normalizeEmail(email);
  if (!isValidEmail(email) || normalizeEmail(confirmation) !== email) return { error: "Digite o e-mail do aluno para confirmar a exclusão." };
  try {
    const client = await requireAdmin();
    const { data, error } = await client.rpc("delete_student_account", { p_email: email, p_expected_user_id: userId });
    if (error) return { error: operationError(error) };
    refreshManagement();
    return { success: true, message: data.already_deleted ? "Este aluno já foi excluído." : `Conta excluída. ${data.returned_quota} convite(s) devolvido(s), ${data.cancelled_tickets} ingresso(s) cancelado(s). ${data.preserved_checkins} entrada(s) preservada(s) no histórico.` };
  } catch {
    return { error: "Não foi possível confirmar a exclusão. Atualize a lista antes de tentar novamente." };
  }
}

export async function setStudentQuota(eventId: string, email: string, total: number) {
  if (!Number.isSafeInteger(total) || total < 0 || !isValidEmail(normalizeEmail(email))) return { error: "Informe uma cota válida." };
  try {
    const client = await requireAdmin();
    const { error } = await client.rpc("admin_set_student_allocation", { p_event_id: eventId, p_email: normalizeEmail(email), p_quota: total, p_mode: "set" });
    if (error) return { error: operationError(error) };
    refreshManagement();
    return { success: true, message: "Cota atualizada. O saldo do evento foi recalculado." };
  } catch { return { error: "Não foi possível atualizar a cota. Tente novamente." }; }
}

export async function resetManagedStudentPassword(email: string, userId: string | null, password: string, confirmation: string) {
  email = normalizeEmail(email);
  if (!isValidEmail(email) || typeof password !== "string" || password.length < 6 || password.length > 128 || !password.trim()) return { error: "Informe uma senha de 6 a 128 caracteres." };
  if (password !== confirmation) return { error: "As senhas não coincidem." };
  try {
    const client = await requireAdmin();
    if (!userId) {
      const { data, error } = await client.from("allocations").select("event_id").eq("student_email", email).is("archived_at", null).limit(1).maybeSingle();
      if (error || !data) return { error: "Vínculo do aluno não encontrado. Atualize a lista." };
      const form = new FormData(); form.set("email", email); form.set("password", password); form.set("confirmation", confirmation);
      const response = await resetStudentPassword(data.event_id, form);
      if (response.success) refreshManagement();
      return response;
    }
    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error || !data.user || normalizeEmail(data.user.email) !== email) return { error: "A conta mudou. Atualize a lista." };
    await verifyStudentAccount(admin, userId);
    const { error: updateError } = await admin.auth.admin.updateUserById(userId, { password, email_confirm: true });
    if (updateError) return { error: authErrorMessage(updateError.code) };
    refreshManagement();
    return { success: true, message: "Senha redefinida para todos os eventos desta conta. Informe a nova senha ao aluno por um canal privado." };
  } catch { return { error: "Não foi possível redefinir a senha. Confira o perfil da conta e tente novamente." }; }
}
