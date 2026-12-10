"use client";

import { ReactNode, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ticket, LogOut, Calendar, Users, ShieldCheck, ChartNoAxesCombined } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { motion } from "framer-motion";

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    const fetchUser = async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setUserEmail(user.email ?? null);
      }
    };
    fetchUser();
  }, []);

  const handleSignOut = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/login";
  };

  const navItems = [
    { href: "/admin/events", icon: Calendar, label: "Eventos" },
    { href: "/admin/dashboard", icon: ChartNoAxesCombined, label: "Dashboard" },
    { href: "/admin/students", icon: Users, label: "Alunos" },
    { href: "/admin/organizers", icon: ShieldCheck, label: "Organizadores" },
  ];

  return (
    <div className="min-h-svh flex flex-col md:h-svh md:flex-row w-full relative md:overflow-hidden bg-background">
      {/* Decorative Blur Backgrounds */}

      <aside className="w-full md:w-64 md:shrink-0 border-b md:border-b-0 md:border-r border-white/10 bg-card flex flex-col z-10">
        <div className="p-5 md:p-7 flex items-center gap-3">
          <div className="bg-primary p-3 rounded-2xl shadow-lg shadow-primary/30">
            <Ticket className="w-7 h-7 text-primary-foreground" />
          </div>
          <span className="font-bold text-2xl tracking-tight text-white">Link-in</span>
        </div>
        
        <nav aria-label="Navegação administrativa" className="flex md:block md:flex-1 gap-1 px-3 pb-3 md:space-y-2 md:mt-4 overflow-x-auto">
          {navItems.map((item) => {
            const isActive = pathname.startsWith(item.href);
            return (
              <Link key={item.href} href={item.href} aria-current={isActive ? "page" : undefined} className="relative block shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-primary">
                {isActive && (
                  <motion.div
                    layoutId="admin-active-nav"
                    className="absolute inset-0 bg-primary/10 border border-primary/20 rounded-xl"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ type: "spring", stiffness: 300, damping: 30 }}
                  />
                )}
                <span className={`relative flex items-center gap-3 px-4 py-3 rounded-xl font-medium transition-colors duration-200 z-10 ${isActive ? "text-primary" : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5"}`}>
                  <item.icon className="w-5 h-5" />
                  {item.label}
                </span>
              </Link>
            );
          })}
        </nav>
        
        <div className="px-4 py-3 border-t border-white/10 md:m-4 flex items-center justify-between gap-2">
          <Link href="/admin/profile" className="flex items-center gap-3 overflow-hidden flex-1 bg-white/5 hover:bg-white/10 transition-colors rounded-2xl p-2 -m-2">
            <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
              <span className="text-primary font-bold text-sm">
                {userEmail ? userEmail.charAt(0).toUpperCase() : "A"}
              </span>
            </div>
            <div className="flex flex-col overflow-hidden">
              <span className="text-sm font-semibold text-white truncate">Administrador</span>
              <span className="text-xs text-zinc-400 truncate w-28">{userEmail || "Carregando..."}</span>
            </div>
          </Link>
          <button 
            onClick={handleSignOut}
            title="Sair da plataforma"
            className="p-2.5 text-zinc-400 hover:text-red-400 hover:bg-red-500/10 rounded-xl transition-all duration-200 shrink-0"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </aside>
      
      <main className="min-w-0 flex-1 p-5 sm:p-8 lg:p-10 md:overflow-y-auto z-10 relative">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="max-w-7xl mx-auto h-full"
        >
          {children}
        </motion.div>
      </main>
    </div>
  );
}
