"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect } from "react";
import { cn } from "@/lib/utils";
import {
  LayoutDashboard,
  Briefcase,
  Search,
  Target,
  Star,
  Database,
  ChevronDown,
  Filter,
  Bell,
  Upload,
  CalendarDays,
  Globe,
  BarChart2,
} from "lucide-react";

// 7 item inti — selalu tampil
const CORE_ITEMS = [
  { href: "/", label: "Beranda", icon: LayoutDashboard },
  { href: "/portfolio", label: "Portofolio", icon: Briefcase },
  { href: "/explorer", label: "Cari Aset", icon: Search },
  { href: "/screener", label: "Screener", icon: Filter },
  { href: "/decisions", label: "Rekomendasi", icon: Target },
  { href: "/watchlist", label: "Daftar Pantau", icon: Star },
  { href: "/settings", label: "Pengaturan", icon: Database },
];

// Item lanjutan — collapse by default
const ADVANCED_ITEMS = [
  { href: "/screener/etf", label: "Pembanding ETF", icon: BarChart2 },
  { href: "/alerts", label: "Alert Rules", icon: Bell },
  { href: "/portfolio/import", label: "Import Transaksi", icon: Upload },
  { href: "/daily", label: "Daily Intelligence", icon: CalendarDays },
  { href: "/macro", label: "Makro & Kebijakan", icon: Globe },
];

const STORAGE_KEY = "si_sidebar_advanced";

export function Sidebar() {
  const pathname = usePathname();
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Buka otomatis jika halaman aktif ada di advanced list
  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "1") {
      setAdvancedOpen(true);
      return;
    }
    const isAdvancedActive = ADVANCED_ITEMS.some(
      (item) => pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href))
    );
    if (isAdvancedActive) setAdvancedOpen(true);
  }, [pathname]);

  function toggleAdvanced() {
    const next = !advancedOpen;
    setAdvancedOpen(next);
    localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
  }

  function isActive(href: string) {
    return pathname === href || (href !== "/" && pathname.startsWith(href));
  }

  return (
    <aside className="w-56 bg-gray-950 border-r border-blue-900/30 flex flex-col min-h-screen sticky top-0">
      {/* Logo */}
      <div className="px-4 py-5 border-b border-blue-900/30">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-blue-500 flex items-center justify-center shrink-0">
            <BarChart2 size={13} className="text-white" />
          </div>
          <span className="text-sm font-bold text-white tracking-tight">Stock Intel</span>
        </div>
        <p className="text-xs text-sky-400 mt-1.5 ml-8">IDX · US · Riset pribadi</p>
      </div>

      <nav className="flex-1 py-3 overflow-y-auto">
        {/* Core items */}
        <div className="space-y-0.5 px-2">
          {CORE_ITEMS.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={cn(
                "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-all",
                isActive(href)
                  ? "bg-blue-900/40 text-white font-semibold border-l-2 border-blue-400 pl-[10px]"
                  : "text-slate-300 hover:text-white hover:bg-blue-900/20"
              )}
            >
              <Icon size={15} strokeWidth={isActive(href) ? 2 : 1.75} className={isActive(href) ? "text-blue-400" : ""} />
              {label}
            </Link>
          ))}
        </div>

        {/* Advanced toggle */}
        <div className="mt-3 px-2">
          <button
            onClick={toggleAdvanced}
            className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs text-blue-400 hover:text-blue-300 hover:bg-blue-900/20 transition-colors"
          >
            <span className="uppercase tracking-widest font-bold text-[10px]">Fitur Lanjutan</span>
            <ChevronDown
              size={11}
              className={cn("transition-transform duration-200", advancedOpen && "rotate-180")}
            />
          </button>

          {advancedOpen && (
            <div className="mt-1 space-y-0.5">
              {ADVANCED_ITEMS.map(({ href, label, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-all",
                    isActive(href)
                      ? "bg-blue-900/40 text-white font-semibold border-l-2 border-blue-400 pl-[10px]"
                      : "text-slate-300 hover:text-white hover:bg-blue-900/20"
                  )}
                >
                  <Icon size={15} strokeWidth={isActive(href) ? 2 : 1.75} className={isActive(href) ? "text-blue-400" : ""} />
                  {label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </nav>

      <div className="px-4 py-3 border-t border-blue-900/30">
        <p className="text-[11px] text-sky-400/60">Bukan nasihat investasi</p>
      </div>
    </aside>
  );
}
