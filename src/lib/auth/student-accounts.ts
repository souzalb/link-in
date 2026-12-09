import "server-only";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { authErrorMessage, normalizeEmail } from "./credentials";

// Loaded lazily once per allocation request, never cached across requests.
export function studentAccountLookup(client: SupabaseClient) {
  let directory: Promise<Map<string, User>> | undefined;
  return async (email: string): Promise<User | undefined> => {
    directory ??= (async () => {
      const users = new Map<string, User>();
      for (let page = 1; ; page++) {
        const { data, error } = await client.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw new Error("Não foi possível consultar as contas. Tente novamente.");
        for (const user of data.users) users.set(normalizeEmail(user.email), user);
        if (data.users.length < 200) return users;
      }
    })();
    return (await directory).get(normalizeEmail(email));
  };
}

export async function verifyStudentAccount(client: SupabaseClient, userId: string) {
  const { data, error } = await client.from("user_roles").select("role")
    .eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Não foi possível verificar o perfil do aluno.");
  // Legacy student accounts have no role row; privileged accounts must never be reset here.
  if (data && data.role !== "student") throw new Error("Este e-mail pertence a uma conta de organizador ou scanner. Use uma conta de aluno.");
}

export async function ensureStudentAccount(
  client: SupabaseClient,
  email: string,
  initialPassword: string,
  lookup = studentAccountLookup(client),
) {
  try {
    const { error } = await client.auth.admin.createUser({
      email: normalizeEmail(email), password: initialPassword, email_confirm: true,
    });
    if (!error) return { success: true, created: true };
    if (!["email_exists", "user_already_exists"].includes(error.code ?? "") &&
        !error.message.toLowerCase().includes("already been registered")) {
      return { error: authErrorMessage(error.code) };
    }
    const user = await lookup(email);
    if (!user) return { error: "Conta existente não localizada. Tente novamente antes de distribuir os convites." };
    await verifyStudentAccount(client, user.id);
    // Allocation changes must never silently overwrite an existing password.
    return { success: true, created: false };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Não foi possível preparar o acesso do aluno." };
  }
}
