import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";

export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // Get user role
  const { data: roleData, error: roleError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (roleError) {
    return (
      <main className="mx-auto max-w-md space-y-4 p-8">
        <h1 className="text-xl font-semibold">Não foi possível carregar seu acesso</h1>
        <p role="alert">Seu login foi realizado, mas houve uma falha ao consultar seu perfil. Tente novamente.</p>
        {/* A full reload retries the failed profile query instead of reusing the route cache. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="underline">Tentar novamente</a>
      </main>
    );
  }

  const role = roleData?.role;

  if (role === "admin" || role === "super_admin") {
    redirect("/admin/events");
  } else if (role === "scanner") {
    redirect("/scanner");
  } else {
    // Default to student portal
    redirect("/student");
  }
}
