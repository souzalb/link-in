"use server";

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";

function errorMessage(error: { code?: string; message: string }) {
  return error.code === "P0001" || error.code === "42501" ? error.message : "Não foi possível concluir a operação. Tente novamente ou contate a organização.";
}
function refreshTickets() {
  revalidatePath("/student");
  revalidatePath("/admin/students");
  revalidatePath("/admin/dashboard");
  revalidatePath("/admin/events", "layout");
}

export async function issueTicket(formData: FormData) {
  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { error: "Sessão expirada. Entre novamente." };
    const { data, error } = await client.rpc("issue_student_ticket", {
      p_allocation_id: formData.get("allocation_id"), p_event_id: formData.get("event_id"),
      p_guest_name: formData.get("guest_name"), p_guest_phone: formData.get("guest_phone"),
    });
    if (error) return { error: errorMessage(error) };
    refreshTickets();
    return { success: true, ticketId: data as string };
  } catch { return { error: "Não foi possível confirmar a emissão. Atualize a lista de ingressos antes de tentar novamente." }; }
}

export async function revokeTicket(ticketId: string, allocationId: string) {
  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { error: "Sessão expirada. Entre novamente." };
    const { error } = await client.rpc("revoke_student_ticket", { p_ticket_id: ticketId, p_allocation_id: allocationId });
    if (error) return { error: errorMessage(error) };
    refreshTickets();
    return { success: true };
  } catch { return { error: "Não foi possível confirmar o cancelamento. Atualize a lista antes de tentar novamente." }; }
}

export async function returnQuota(allocationId: string) {
  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { error: "Sessão expirada. Entre novamente." };
    const { error } = await client.rpc("return_student_quota", { p_allocation_id: allocationId });
    if (error) return { error: errorMessage(error) };
    refreshTickets();
    return { success: true };
  } catch { return { error: "Não foi possível confirmar a devolução. Atualize a página antes de tentar novamente." }; }
}
