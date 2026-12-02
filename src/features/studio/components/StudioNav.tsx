"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId } from "react";
import { cn } from "@/lib/utils";

interface Org { id: string; name: string; role: "owner" | "manager" | "viewer" }
const ROLE = { owner: "Owner", manager: "Manager", viewer: "Viewer" } as const;

/**
 * Left navigation. Only what is built is shown (Overview, Events); the selected organization lives in `?org=` so a link or a
 * reload keeps it, and every link carries it forward. A person in several organizations gets a switcher.
 */
export function StudioNav({ orgs, showAnalytics = false }: { orgs: Org[]; showAnalytics?: boolean }) {
  const path = usePathname();
  const sp = useSearchParams();
  const router = useRouter();
  const selectId = useId();
  const current = orgs.find((o) => o.id === sp.get("org")) ?? orgs[0]!;
  const withOrg = (href: string) => (sp.get("org") ? `${href}?org=${current.id}` : href);

  const items = [
    { href: "/studio", label: "Overview", active: path === "/studio" },
    { href: "/studio/events", label: "Events", active: path.startsWith("/studio/events") },
    ...(showAnalytics ? [{ href: "/studio/analytics", label: "Analytics", active: path === "/studio/analytics" }] : []),
  ];

  return (
    <nav aria-label="Studio" className="border-b border-studio-border bg-studio-panel p-3 lg:w-60 lg:shrink-0 lg:border-b-0 lg:border-r lg:p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {orgs.length > 1 ? (
          <div className="min-w-0 flex-1">
            <label htmlFor={selectId} className="sr-only">Organization</label>
            <select id={selectId} value={current.id} onChange={(e) => router.push(`${path === "/studio/analytics" ? path : "/studio"}?org=${e.target.value}`)}
              className="min-h-9 w-full rounded-sm border border-studio-border bg-surface px-2 text-sm">
              {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </div>
        ) : (
          <p className="min-w-0 flex-1 truncate text-sm font-semibold">{current.name}</p>
        )}
        <span className="rounded-pill bg-sand px-2 py-0.5 text-xs font-semibold">{ROLE[current.role]}</span>
      </div>
      <ul className="flex gap-1 lg:flex-col">
        {items.map((i) => (
          <li key={i.href}>
            <Link href={withOrg(i.href)} aria-current={i.active ? "page" : undefined}
              className={cn("flex min-h-9 items-center rounded-sm px-3 text-sm font-medium", i.active ? "bg-ink text-paper" : "hover:bg-studio-bg")}>
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
      {current.role === "viewer" ? (
        <p className="mt-4 rounded-sm border border-studio-border bg-studio-bg p-2 text-xs text-text-secondary">View only. Ask an owner or manager to make changes.</p>
      ) : null}
    </nav>
  );
}
