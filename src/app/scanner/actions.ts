"use server";

import { createClient } from "@/utils/supabase/server";
import { parseTicketToken } from "@/lib/ticket-token";
import type { ScanResult } from "@/components/scanner/scanner-session";

export async function validateTicket(decodedText: string): Promise<ScanResult> {
  try {
    const qrToken = parseTicketToken(decodedText);
    if (!qrToken) return { success: false, message: "QR Code inválido. Leia o código de um ingresso Link-in." };
    const supabase = await createClient();

    // Server Actions authorize requests independently of route middleware.
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, technical: true, message: "Sessão expirada. Entre novamente para continuar." };
    }

    const { data: role, error: roleError } = await supabase.from("user_roles")
      .select("role").eq("user_id", user.id).single();
    if (roleError || !role || !["scanner", "admin", "super_admin"].includes(role.role)) {
      return { success: false, technical: true, message: "Não foi possível autorizar este acesso. Entre com uma conta de scanner ou organizador." };
    }

    // 2. Fetch the ticket using the qr_token
    const { data: ticket, error: ticketError } = await supabase
      .from("tickets")
      .select("*, events(title)")
      .eq("qr_token", qrToken)
      .maybeSingle();

    if (ticketError) {
      return { success: false, technical: true, message: "Não foi possível consultar o ingresso. Confira a conexão e tente novamente." };
    }
    if (!ticket) {
      return { success: false, message: "Ingresso não encontrado ou token inválido." };
    }

    if (ticket.status === 'revoked') {
      return { success: false, message: "INGRESSO CANCELADO/REVOGADO." };
    }

    // 3. Fraud Prevention: Check if already checked in
    if (ticket.status === "checked_in") {
      const time = new Date(ticket.checked_in_at).toLocaleString("pt-BR", { timeZone: 'America/Sao_Paulo' });
      return { success: false, message: `INGRESSO JÁ UTILIZADO em ${time}.` };
    }

    if (ticket.status !== "issued") {
      return { success: false, message: "Ingresso ainda não emitido. Consulte a organização do evento." };
    }

    // Compare-and-set: only an issued ticket can become checked_in.
    const { data: updatedTicket, error: updateError } = await supabase
      .from("tickets")
      .update({
        status: "checked_in",
        checked_in_at: new Date().toISOString(),
      })
      .eq("id", ticket.id)
      .eq("status", "issued")
      .select("id")
      .maybeSingle();

    if (updateError) {
      console.error("Update error:", updateError);
      return { success: false, technical: true, message: "Não foi possível confirmar o check-in. Leia novamente e confira se o ingresso já foi utilizado antes de liberar a entrada." };
    }

    // A concurrent scanner or revocation may have changed the row after the read.
    if (!updatedTicket) {
      return { success: false, message: "Ingresso já processado ou indisponível. A entrada não foi autorizada nesta leitura; consulte a organização." };
    }

    const eventTitle = ticket.events?.title || "Evento";
    return { success: true, message: `Check-in realizado para ${ticket.guest_name} (${eventTitle}).` };
  } catch (err) {
    console.error(err);
    return { success: false, technical: true, message: "Não foi possível confirmar a validação. Leia novamente e confira o registro antes de liberar a entrada." };
  }
}
