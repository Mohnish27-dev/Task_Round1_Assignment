"use client";

import Image from "next/image";
import Link from "next/link";
import { BriefcaseBusiness, ChevronDown, CreditCard, LogOut, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/UI/shadcn/popover";
import useAuth from "@/hooks/Auth/useAuth";

export default function HiringHeader({ name = "User", tenant, manager, base }) {
  const { setTheme, resolvedTheme } = useTheme();
  const { handleLogout, isSigningOut } = useAuth();
  const role = manager ? "Hiring manager" : "IT vendor";
  const initials = name.split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();

  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex h-[72px] max-w-[1296px] items-center gap-5 px-4 sm:px-8">
        <Link href={base} className="shrink-0">
          <Image src="/assets/logos/zelosify_Dark.png" width={116} height={29}
            className="w-24 dark:invert sm:w-[116px]" alt="Zelosify" priority />
        </Link>
        <nav className="ml-5 hidden h-full gap-6 text-sm font-medium md:flex">
          <Link className="flex items-center gap-2 border-b-2 border-indigo-600 text-indigo-700 dark:text-indigo-300" href={base}>
            <BriefcaseBusiness size={17} /> Openings
          </Link>
          {!manager && <Link className="flex items-center gap-2 text-secondary hover:text-primary" href="/vendor/payments">
            <CreditCard size={17} /> Payments
          </Link>}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <button type="button" aria-label="Toggle dark mode" title="Toggle dark mode"
            className="rounded-lg p-2 text-secondary hover:bg-accent"
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
            <Sun size={19} className="hidden dark:block" />
            <Moon size={19} className="dark:hidden" />
          </button>
          <Popover>
            <PopoverTrigger className="flex min-w-0 items-center gap-2.5 border-l border-border pl-4 text-left" aria-label="Account menu">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-indigo-100 text-sm font-semibold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">{initials}</span>
              <span className="hidden min-w-0 sm:block">
                <span className="block truncate text-sm font-semibold">{name}</span>
                <span className="block text-xs text-secondary">{role}</span>
              </span>
              <ChevronDown className="shrink-0 text-secondary" size={15} />
            </PopoverTrigger>
            <PopoverContent align="end" className="hiring w-64 border-border bg-background p-2 text-foreground" sideOffset={12}>
              <div className="border-b border-border px-3 py-2 text-sm">
                <p className="break-words font-medium">{name}</p>
                <p className="mt-1 text-xs text-secondary">{[role, tenant].filter(Boolean).join(" · ")}</p>
              </div>
              <button className="mt-1 flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                disabled={isSigningOut} onClick={() => handleLogout().catch(() => toast.error("Could not sign out. Please try again."))}>
                <LogOut size={16} /> {isSigningOut ? "Signing out…" : "Sign out"}
              </button>
            </PopoverContent>
          </Popover>
        </div>
      </div>
    </header>
  );
}
