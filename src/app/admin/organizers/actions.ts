"use server";

import { createAdminClient } from "@/utils/supabase/admin";
import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";

type Role = "admin" | "super_admin";
type Organizer = { id: string; email: string; name: string; created_at: string; role: Role };

async function getCallerRole() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.from("user_roles").select("role").eq("user_id", user.id).single();
  return { userId: user.id, role: data?.role as Role | undefined };
}

// ─── Create ──────────────────────────────────────────────────────────────────

export async function createOrganizer(formData: FormData) {
  const caller = await getCallerRole();
  if (!caller) return { error: "Not authenticated" };
  if (!["admin", "super_admin"].includes(caller.role ?? "")) return { error: "Sem permissão." };

  const adminClient = createAdminClient();
  const name = formData.get("name") as string;
  const email = (formData.get("email") as string).trim().toLowerCase();
  const password = formData.get("password") as string;
  const role = (formData.get("role") as string) || "admin";

  // Only super_admin can create super_admins
  if (role === "super_admin" && caller.role !== "super_admin") {
    return { error: "Apenas Super Admins podem criar outros Super Admins." };
  }

  if (password.length < 6) return { error: "A senha deve ter no mínimo 6 caracteres." };

  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name },
  });

  if (createError) {
    const isExisting =
      createError.message.toLowerCase().includes("already been registered") ||
      createError.code === "email_exists";
    return { error: isExisting ? "Já existe um usuário com esse e-mail." : createError.message };
  }

  const { error: roleError } = await adminClient
    .from("user_roles")
    .upsert({ user_id: created.user.id, role }, { onConflict: "user_id" });

  if (roleError) return { error: `Usuário criado, mas falha ao atribuir role: ${roleError.message}` };

  revalidatePath("/admin/organizers");
  return { success: true };
}

// ─── Edit ─────────────────────────────────────────────────────────────────────

export async function editOrganizer(targetUserId: string, formData: FormData) {
  const caller = await getCallerRole();
  if (!caller) return { error: "Not authenticated" };
  if (caller.role !== "super_admin") return { error: "Apenas Super Admins podem editar organizadores." };

  const adminClient = createAdminClient();
  const name = formData.get("name") as string;
  const role = (formData.get("role") as string) || "admin";

  const { error: authError } = await adminClient.auth.admin.updateUserById(targetUserId, {
    user_metadata: { name },
  });
  if (authError) return { error: authError.message };

  const { error: roleError } = await adminClient
    .from("user_roles")
    .upsert({ user_id: targetUserId, role }, { onConflict: "user_id" });
  if (roleError) return { error: roleError.message };

  revalidatePath("/admin/organizers");
  return { success: true };
}

// ─── Reset Password ───────────────────────────────────────────────────────────

export async function resetOrganizerPassword(targetUserId: string, newPassword: string) {
  const caller = await getCallerRole();
  if (!caller) return { error: "Not authenticated" };
  if (caller.role !== "super_admin") return { error: "Apenas Super Admins podem resetar senhas." };
  if (newPassword.length < 6) return { error: "A senha deve ter no mínimo 6 caracteres." };

  const adminClient = createAdminClient();
  const { error } = await adminClient.auth.admin.updateUserById(targetUserId, { password: newPassword });
  if (error) return { error: error.message };

  return { success: true };
}

// ─── Delete ───────────────────────────────────────────────────────────────────

export async function deleteOrganizer(targetUserId: string) {
  const caller = await getCallerRole();
  if (!caller) return { error: "Not authenticated" };
  if (caller.role !== "super_admin") return { error: "Apenas Super Admins podem excluir organizadores." };
  if (caller.userId === targetUserId) return { error: "Você não pode excluir a si mesmo." };

  const adminClient = createAdminClient();

  await adminClient.from("user_roles").delete().eq("user_id", targetUserId);
  const { error } = await adminClient.auth.admin.deleteUser(targetUserId);
  if (error) return { error: error.message };

  revalidatePath("/admin/organizers");
  return { success: true };
}

// ─── List ─────────────────────────────────────────────────────────────────────

export async function getOrganizers(): Promise<{
  organizers: Organizer[]; callerRole: Role | null; error?: string;
}> {
  try {
    // Authorize before using the service-role client, which bypasses RLS.
    const caller = await getCallerRole();
    if (!caller || !["admin", "super_admin"].includes(caller.role ?? "")) {
      return { organizers: [], callerRole: null, error: "Entre com uma conta de organizador para visualizar esta lista." };
    }
    const callerRole = caller.role as Role;
    const adminClient = createAdminClient();
    const organizers: Organizer[] = [];
    const pageSize = 100;

    for (let offset = 0; ; offset += pageSize) {
      const { data: roles, error } = await adminClient.from("user_roles")
        .select("user_id, role")
        .in("role", ["admin", "super_admin"])
        .order("user_id")
        .range(offset, offset + pageSize - 1);
      if (error || !roles) throw new Error("Unable to load organizer roles");

      // Fetch only organizers, independently of the paginated Auth user directory.
      // Limit concurrent requests for larger teams.
      for (let index = 0; index < roles.length; index += 10) {
        const batch = await Promise.all(roles.slice(index, index + 10).map(async (row) => {
          const { data, error: userError } = await adminClient.auth.admin.getUserById(row.user_id);
          if (userError || !data.user) throw new Error("Unable to load organizer account");
          const user = data.user;
          return {
            id: user.id,
            email: user.email ?? "",
            name: typeof user.user_metadata?.name === "string" ? user.user_metadata.name : "",
            created_at: user.created_at,
            role: row.role as Role,
          };
        }));
        organizers.push(...batch);
      }
      if (roles.length < pageSize) break;
    }

    organizers.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, "pt-BR") || a.id.localeCompare(b.id));
    return { organizers, callerRole };
  } catch {
    // Never present a partial or failed response as an empty, complete list.
    return { organizers: [], callerRole: null, error: "Não foi possível carregar a lista completa de organizadores. Tente novamente." };
  }
}
