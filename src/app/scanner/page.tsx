"use client";

import { validateTicket } from "./actions";
import { QRScanner } from "@/components/scanner/QRScanner";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/utils/supabase/client";

export default function ScannerPage() {
  const handleScanSuccess = async (decodedText: string) => {
    return await validateTicket(decodedText);
  };

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/login";
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-white flex flex-col p-4 md:p-8 relative">
      <header className="flex items-center justify-between mb-8 z-10">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Controle de Acesso</h1>
          <p className="text-sm text-zinc-400">Escaneie os ingressos digitais</p>
        </div>
        <Button variant="ghost" size="icon" onClick={handleLogout} className="text-zinc-400 hover:text-white hover:bg-white/10 rounded-xl">
          <LogOut className="h-5 w-5" />
        </Button>
      </header>

      <main className="flex-1 flex flex-col items-center justify-start relative z-10 pt-12">
        <QRScanner onScanSuccess={handleScanSuccess} />
      </main>

      {/* Subtle background glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-primary/20 rounded-full blur-[100px] pointer-events-none"></div>
    </div>
  );
}
