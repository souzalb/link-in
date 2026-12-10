"use server";

import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ensureStudentAccount, studentAccountLookup } from "@/lib/auth/student-accounts";
import { normalizeEmail } from "@/lib/auth/credentials";

export async function updateEvent(eventId: string, formData: FormData) {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const title = formData.get("title") as string;
  const description = formData.get("description") as string;
  const date = formData.get("date") as string;
  const location = formData.get("location") as string;
  const estimated_graduates = parseInt(formData.get("estimated_graduates") as string || "0", 10);
  const invites_per_student = parseInt(formData.get("invites_per_student") as string || "3", 10);
  const rsvp_deadline_days = parseInt(formData.get("rsvp_deadline_days") as string || "7", 10);
  const message_template = formData.get("message_template") as string | null;

  const bannerFile = formData.get("banner_file") as File | null;
  let banner_url: string | undefined = undefined;

  if (bannerFile && bannerFile.size > 0) {
    const fileExt = bannerFile.name.split('.').pop();
    const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;

    const adminClient = createAdminClient();

    const { error: uploadError } = await adminClient.storage
      .from("banners")
      .upload(fileName, bannerFile);

    if (uploadError) return { error: `Upload falhou: ${uploadError.message}` };

    const { data: publicUrlData } = adminClient.storage
      .from("banners")
      .getPublicUrl(fileName);

    banner_url = publicUrlData.publicUrl;
  }

  const updatePayload: Record<string, unknown> = {
    title,
    description,
    date: new Date(date + "-03:00").toISOString(),
    location,
    estimated_graduates,
    invites_per_student,
    rsvp_deadline_days,
    message_template,
  };

  if (banner_url !== undefined) {
    updatePayload.banner_url = banner_url;
  }

  const { error } = await supabase
    .from("events")
    .update(updatePayload)
    .eq("id", eventId);

  if (error) return { error: error.message };

  revalidatePath(`/admin/events/${eventId}`);
  revalidatePath("/admin/events");
  redirect(`/admin/events/${eventId}`);
}

export async function bulkAllocate(eventId: string, emailsText: string, quota: number) {
  if (!Number.isSafeInteger(quota) || quota < 1) return { error: "Informe uma cota inteira maior que zero." };
  const supabase = await createClient();
  const adminClient = createAdminClient();

  // Basic security check to ensure caller is admin
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };
  
  const { data: roleData } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .single();

  if (!["admin", "super_admin"].includes(roleData?.role ?? "")) return { error: "Not authorized" };

  // Parse entries: each line must be "email,cpfPrefix"
  const rawLines = emailsText.split(/\n/).map(l => l.trim()).filter(l => l.length > 0);

  if (rawLines.length === 0) return { error: "Nenhuma entrada encontrada." };

  // Validate and parse each line
  const parsed: { email: string; cpfPrefix: string }[] = [];
  for (const line of rawLines) {
    const commaIdx = line.indexOf(",");
    if (commaIdx === -1) {
      return { error: `Formato inválido na linha: "${line}". Use o formato: email,123456` };
    }
    const email = line.slice(0, commaIdx).trim().toLowerCase();
    const cpfPrefix = line.slice(commaIdx + 1).trim().replace(/\D/g, "");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { error: `E-mail inválido: "${email}"` };
    }
    if (cpfPrefix.length !== 6) {
      return { error: `O prefixo do CPF de "${email}" deve ter exatamente 6 dígitos. Recebido: "${line.slice(commaIdx + 1).trim()}"` };
    }
    parsed.push({ email, cpfPrefix });
  }

  // Remove duplicates by email (keep last occurrence)
  const deduped = parsed.reduce((acc, entry) => {
    acc.set(entry.email, entry);
    return acc;
  }, new Map<string, { email: string; cpfPrefix: string }>());
  const entries = Array.from(deduped.values());
  const emails = entries.map(e => e.email);

  if (emails.length === 0) return { error: "Nenhum e-mail válido encontrado." };

  // Fetch event capacity and current allocations
  const { data: event } = await supabase
    .from("events")
    .select("estimated_graduates, invites_per_student, allocations(student_email, total_quota, used_quota)")
    .eq("id", eventId)
    .single();

  if (!event) return { error: "Evento não encontrado." };

  const maxQuota = event.estimated_graduates * (event.invites_per_student || 3);
  const currentAllocations = event.allocations || [];
  const currentTotalQuota = currentAllocations.reduce((acc: number, alloc: { total_quota: number }) => acc + alloc.total_quota, 0);

  // Calculate net change
  let netQuotaChange = 0;
  for (const email of emails) {
    const existing = currentAllocations.find((a: { student_email: string; total_quota: number; used_quota: number }) => a.student_email === email);
    if (existing) {
      if (quota < existing.used_quota) {
        return { error: `Não é possível reduzir a cota de ${email} para ${quota}, pois ele já utilizou ${existing.used_quota}.` };
      }
      netQuotaChange += (quota - existing.total_quota);
    } else {
      netQuotaChange += quota;
    }
  }

  const availableQuota = maxQuota - currentTotalQuota;
  if (netQuotaChange > availableQuota) {
    return { error: `Limite excedido! Você está tentando alocar mais ${netQuotaChange} convite(s), mas só há ${availableQuota} disponível(is).` };
  }

  let successCount = 0;
  let errorCount = 0;
  const failures: string[] = [];
  const lookupAccount = studentAccountLookup(adminClient);

  for (const { email, cpfPrefix } of entries) {
    const account = await ensureStudentAccount(adminClient, email, cpfPrefix, lookupAccount);
    if (account.error) {
      errorCount++;
      failures.push(`${email}: ${account.error}`);
      continue;
    }
    // 2. Upsert allocation
    const { error: allocError } = await supabase.rpc("admin_set_student_allocation", {
      p_event_id: eventId, p_email: email, p_quota: quota, p_mode: "set",
    });

    if (allocError) {
      console.error(`Failed allocation for ${email}:`, allocError);
      errorCount++;
      failures.push(`${email}: não foi possível gravar a cota. A conta pode já ter sido criada; tente novamente.`);
    } else {
      successCount++;
    }
  }

  revalidatePath(`/admin/events/${eventId}`);
  revalidatePath("/admin/students");
  revalidatePath("/admin/dashboard");
  return {
    success: errorCount === 0,
    error: errorCount > 0 ? `${successCount} aluno(s) cadastrado(s). Falhas: ${failures.join("; ")}` : undefined,
    message: `${successCount} aluno(s) cadastrado(s) com sucesso.` + (errorCount > 0 ? ` Falhas: ${errorCount}.` : "")
  };
}

export async function deleteEvent(eventId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const { error } = await supabase.from("events").delete().eq("id", eventId);
  
  if (error) {
    return { error: error.message };
  }

  revalidatePath("/admin/events");
  redirect("/admin/events");
}

export async function singleAllocate(eventId: string, email: string, cpfPrefix: string, additionalQuota: number) {
  if (!Number.isSafeInteger(additionalQuota) || additionalQuota < 1) return { error: "Informe uma quantidade inteira maior que zero." };
  email = normalizeEmail(email);
  const supabase = await createClient();
  const adminClient = createAdminClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };
  
  const { data: roleData } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .single();

  if (!["admin", "super_admin"].includes(roleData?.role ?? "")) return { error: "Not authorized" };

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: `E-mail inválido: "${email}"` };
  }
  if (cpfPrefix.replace(/\D/g, "").length !== 6) {
    return { error: "O prefixo do CPF deve ter exatamente 6 dígitos." };
  }

  const cleanCpfPrefix = cpfPrefix.replace(/\D/g, "");

  // Fetch event capacity and current allocations
  const { data: event } = await supabase
    .from("events")
    .select("estimated_graduates, invites_per_student, allocations(student_email, total_quota, used_quota)")
    .eq("id", eventId)
    .single();

  if (!event) return { error: "Evento não encontrado." };

  const maxQuota = event.estimated_graduates * (event.invites_per_student || 3);
  const currentAllocations = event.allocations || [];
  const currentTotalQuota = currentAllocations.reduce((acc: number, alloc: { total_quota: number }) => acc + alloc.total_quota, 0);

  const availableQuota = maxQuota - currentTotalQuota;
  if (additionalQuota > availableQuota) {
    return { error: `Limite excedido! Só há ${availableQuota} convite(s) disponível(is) no evento.` };
  }

  const account = await ensureStudentAccount(adminClient, email, cleanCpfPrefix);
  if (account.error) return { error: account.error };
  // Upsert allocation
  const { data: allocationResult, error: allocError } = await supabase.rpc("admin_set_student_allocation", {
    p_event_id: eventId, p_email: email, p_quota: additionalQuota, p_mode: "add",
  });

  if (allocError) {
    console.error(`Failed allocation for ${email}:`, allocError);
    return { error: "Erro ao alocar convites adicionais." };
  }

  revalidatePath(`/admin/events/${eventId}`);
  revalidatePath("/admin/students");
  revalidatePath("/admin/dashboard");
  return {
    success: true,
    message: `Foram adicionados ${additionalQuota} convite(s) para ${email} (Total agora: ${allocationResult.total_quota}).`
  };
}

export async function bulkRedistribute(eventId: string, emailsText: string, quota: number) {
  if (!Number.isSafeInteger(quota) || quota < 0) return { error: "Informe uma cota inteira válida." };
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };
  
  const { data: roleData } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .single();

  if (!["admin", "super_admin"].includes(roleData?.role ?? "")) return { error: "Not authorized" };

  const rawLines = emailsText.split(/\n/).map(l => l.trim()).filter(l => l.length > 0);
  if (rawLines.length === 0) return { error: "Nenhuma entrada encontrada." };

  const parsed: string[] = [];
  for (const line of rawLines) {
    const email = line.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { error: `E-mail inválido: "${email}"` };
    }
    parsed.push(email);
  }

  const emails = Array.from(new Set(parsed));

  const { data: event } = await supabase
    .from("events")
    .select("estimated_graduates, invites_per_student, allocations(student_email, total_quota, used_quota)")
    .eq("id", eventId)
    .single();

  if (!event) return { error: "Evento não encontrado." };

  const maxQuota = event.estimated_graduates * (event.invites_per_student || 3);
  const currentAllocations = event.allocations || [];
  const currentTotalQuota = currentAllocations.reduce((acc: number, alloc: { total_quota: number }) => acc + alloc.total_quota, 0);

  let netQuotaChange = 0;
  for (const email of emails) {
    const existing = currentAllocations.find((a: { student_email: string; total_quota: number; used_quota: number }) => a.student_email === email);
    if (existing) {
      if (quota < existing.used_quota) {
        return { error: `Não é possível reduzir a cota de ${email} para ${quota}, pois ele já utilizou ${existing.used_quota}.` };
      }
      netQuotaChange += (quota - existing.total_quota);
    } else {
      netQuotaChange += quota;
    }
  }

  const availableQuota = maxQuota - currentTotalQuota;
  if (netQuotaChange > availableQuota) {
    return { error: `Limite excedido! Você está tentando alocar mais ${netQuotaChange} convite(s), mas só há ${availableQuota} disponível(is).` };
  }

  let successCount = 0;
  let errorCount = 0;

  for (const email of emails) {
    const { error: allocError } = await supabase.rpc("admin_set_student_allocation", {
      p_event_id: eventId, p_email: email, p_quota: quota, p_mode: "set",
    });

    if (allocError) {
      console.error(`Failed allocation for ${email}:`, allocError);
      errorCount++;
    } else {
      successCount++;
    }
  }

  revalidatePath(`/admin/events/${eventId}`);
  return {
    success: errorCount === 0,
    error: errorCount ? `${errorCount} aluno(s) não puderam ser atualizados. Confira se possuem conta e se há saldo no evento.` : undefined,
    message: `${successCount} aluno(s) redistribuído(s) com sucesso.`
  };
}
