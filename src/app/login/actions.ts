"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { authErrorMessage, isValidEmail, normalizeEmail } from "@/lib/auth/credentials";

export async function login(formData: FormData) {
  const email = normalizeEmail(formData.get("email"));
  const password = formData.get("password");
  if (!isValidEmail(email) || typeof password !== "string" || !password) {
    return { error: "Informe um e-mail válido e sua senha." };
  }
  try {
    const supabase = await createClient();
    // Preserve the exact password, including leading zeroes and intentional spaces.
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { error: authErrorMessage(error.code) };
  } catch {
    return { error: "Não foi possível conectar ao serviço de login. Tente novamente." };
  }

  revalidatePath("/", "layout");
  redirect("/");
}
