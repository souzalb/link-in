"use server";

import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { authErrorMessage, isValidEmail, normalizeEmail } from "@/lib/auth/credentials";
import { ensureStudentAccount, studentAccountLookup, verifyStudentAccount } from "@/lib/auth/student-accounts";

export async function resetStudentPassword(eventId: string, formData: FormData) {
  const email = normalizeEmail(formData.get("email"));
  const password = formData.get("password");
  const confirmation = formData.get("confirmation");
  if (!isValidEmail(email)) return { error: "Informe um e-mail válido." };
  if (typeof password !== "string" || password.length < 6 || password.length > 128 || !password.trim()) {
    return { error: "A nova senha deve ter entre 6 e 128 caracteres." };
  }
  if (password !== confirmation) return { error: "A confirmação da senha não coincide." };

  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Sessão expirada. Entre novamente." };
    const { data: role, error: roleError } = await supabase.from("user_roles")
      .select("role").eq("user_id", user.id).maybeSingle();
    if (roleError || !["admin", "super_admin"].includes(role?.role ?? "")) {
      return { error: "Apenas organizadores podem redefinir a senha de alunos." };
    }
    const { data: allocation, error: allocationError } = await supabase.from("allocations")
      .select("id").eq("event_id", eventId).eq("student_email", email).maybeSingle();
    if (allocationError) return { error: "Não foi possível conferir o vínculo com o evento. Tente novamente." };
    if (!allocation) return { error: "Este aluno não está cadastrado neste evento. Confira o e-mail." };

    const admin = createAdminClient();
    const lookup = studentAccountLookup(admin);
    const student = await lookup(email);
    if (!student) {
      // Repair legacy allocations that exist without an Auth account.
      const created = await ensureStudentAccount(admin, email, password, lookup);
      if (created.error) return { error: created.error };
      if (created.created) {
        return { success: true, message: "Acesso do aluno criado com a nova senha. Informe a senha ao aluno por um canal privado." };
      }
      // A concurrent creation requires a new lookup before claiming this password was set.
      const account = await studentAccountLookup(admin)(email);
      if (!account) return { error: "Não foi possível confirmar a conta. Tente novamente." };
      await verifyStudentAccount(admin, account.id);
      const { error } = await admin.auth.admin.updateUserById(account.id, { password, email_confirm: true });
      if (error) return { error: authErrorMessage(error.code) };
    } else {
      await verifyStudentAccount(admin, student.id);
      const { error } = await admin.auth.admin.updateUserById(student.id, { password, email_confirm: true });
      if (error) return { error: authErrorMessage(error.code) };
    }
    return { success: true, message: "Senha redefinida. Informe a nova senha ao aluno por um canal privado. Ela vale para todos os eventos desta conta." };
  } catch {
    return { error: "Não foi possível redefinir a senha. Verifique se a conta é de aluno e tente novamente." };
  }
}
