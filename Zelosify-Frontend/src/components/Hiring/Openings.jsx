"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  BriefcaseBusiness, ChartNoAxesCombined, ChevronRight, CodeXml, Database,
  Layers, MapPin, Palette, Search, ShieldCheck, UsersRound,
} from "lucide-react";
import useHiring from "@/hooks/Hiring/useHiring";
import { experience, formatDate } from "@/utils/Hiring/hiringUtils";
import { LoadingRows, LoadError, panel, Pagination, StaleNotice } from "./Controls";
import VirtualRows from "./VirtualRows";

const columns = "lg:grid-cols-[minmax(0,2.15fr)_1.1fr_1.05fr_1.05fr_1.2fr_.65fr_18px] lg:items-center lg:gap-4 lg:px-6";
const specialties = [
  [/security|compliance/i, ShieldCheck, "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300"],
  [/data|machine learning|analytics/i, Database, "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300"],
  [/design|ux|ui\b/i, Palette, "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"],
  [/cloud|devops|platform|architect/i, Layers, "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"],
  [/engineer|developer/i, CodeXml, "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"],
  [/analyst|product/i, ChartNoAxesCombined, "bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300"],
  [/.*/, BriefcaseBusiness, "bg-accent text-primary"],
];

function OpeningRow({ opening, base, list }) {
  const [, Icon, colors] = specialties.find(([pattern]) => pattern.test(opening.title));
  return (
    <div role="row"
      className={`group relative grid grid-cols-2 gap-x-3 gap-y-2 border-b border-border p-4 text-sm text-secondary hover:bg-indigo-50/60 dark:hover:bg-indigo-950/30 lg:grid ${columns}`}>
      <div role="cell" className="col-span-2 flex min-w-0 items-center gap-3 pr-7 lg:col-span-1 lg:pr-0">
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${colors}`}><Icon size={20} /></span>
        <div className="min-w-0">
          {/* The link covers its row, which keeps both the table and link semantics. */}
          <Link prefetch={false} href={`${base}/${opening.id}${list && `?${list}`}`}
            className="break-words font-semibold text-slate-900 after:absolute after:inset-0 group-hover:text-indigo-700 dark:text-white dark:group-hover:text-indigo-300">{opening.title}</Link>
          <p className="mt-0.5 text-xs">
            {experience(opening)}{opening.status !== "OPEN" && ` · ${opening.status === "CLOSED" ? "Closed" : "On hold"}`}
          </p>
        </div>
      </div>
      <div role="cell" className="flex items-center gap-1.5 break-words"><MapPin className="shrink-0" size={14} /> {opening.location || "Unspecified"}</div>
      <div role="cell"><span className="inline-block rounded-md bg-accent px-2 py-1 text-xs font-medium text-primary">{opening.contractType || "Unspecified"}</span></div>
      <div role="cell" className="tabular-nums"><span className="lg:hidden">Posted </span>{formatDate(opening.postedDate)}</div>
      <div role="cell"><span className="lg:hidden">Manager · </span>{opening.hiringManagerName}</div>
      <div role="cell" className="flex items-center gap-1.5 font-medium"><UsersRound size={15} /> {opening.profilesCount} <span className="lg:hidden">profiles</span></div>
      <ChevronRight size={17} className="pointer-events-none absolute right-4 top-7 text-slate-400 group-hover:text-indigo-600 lg:static" />
    </div>
  );
}

/** Search and page on the server. Save list state in the URL for browser back. */
export default function Openings({ manager, base }) {
  const params = useSearchParams();
  const page = Math.max(1, Math.min(100000, Number.parseInt(params.get("page"), 10) || 1));
  const search = (params.get("search") || "").trim().slice(0, 100);
  const [term, setTerm] = useState(search);
  const written = useRef(search);
  const query = new URLSearchParams({ page, limit: manager ? 100 : 10 });
  if (search) query.set("search", search);
  const { data, error, refresh } = useHiring(`${base}?${query}`);

  // Follow navigation, such as the header link, without undoing the user's typing.
  useEffect(() => {
    if (search === written.current) return;
    written.current = search;
    setTerm(search);
  }, [search]);

  useEffect(() => {
    if (term.trim() === search) return;
    const timer = setTimeout(() => {
      written.current = term.trim();
      const next = new URLSearchParams();
      if (term.trim()) next.set("search", term.trim());
      window.history.replaceState(null, "", `${base}?${next}`);
    }, 300);
    return () => clearTimeout(timer);
  }, [base, term, search]);

  function changePage(next) {
    query.set("page", next);
    query.delete("limit");
    window.history.replaceState(null, "", `${base}?${query}`);
    window.scrollTo(0, 0);
  }

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="flex items-center gap-3 text-2xl font-semibold tracking-tight sm:text-3xl">
            {manager ? "My openings" : "Contract openings"}
            {data && <span className="rounded-lg bg-indigo-100 px-2.5 py-1 text-sm font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">{data.total}</span>}
          </h1>
          <p className="mt-2 text-sm text-secondary">
            {manager ? "Review candidate profiles and make hiring decisions." : "Choose an opening to view requirements and submit candidate profiles."}
          </p>
        </div>
        <label className="flex items-center gap-2.5 rounded-lg border border-border bg-background px-3.5 py-2.5 shadow-sm focus-within:ring-2 focus-within:ring-indigo-500">
          <Search size={17} className="text-secondary" />
          <input type="search" value={term} maxLength={100} onChange={event => setTerm(event.target.value)}
            aria-label="Search by title or location" placeholder="Search by title or location"
            className="w-full bg-transparent text-sm placeholder:text-slate-500 focus-visible:!outline-none sm:min-w-60" />
        </label>
      </div>
      {error && data && <StaleNotice message={error} />}
      {error && !data ? <LoadError message={error} retry={refresh} />
        : !data ? <LoadingRows />
        : <section className={`${panel} overflow-hidden`}>
            <div role="table" aria-label="Contract openings" aria-rowcount={data.total + 1}>
              <div role="row" className={`hidden border-b border-border bg-tableHeader py-3.5 text-xs font-semibold text-secondary lg:grid ${columns}`}>
                {["Title", "Location", "Contract type", "Posted date", "Hiring manager", manager ? "Profiles" : "My profiles"].map(label => (
                  <div key={label} role="columnheader">{label}</div>
                ))}
              </div>
              <VirtualRows rows={data.openings}>
                {opening => <OpeningRow key={opening.id} opening={opening} base={base} list={params.toString()} />}
              </VirtualRows>
            </div>
            {!data.openings.length && (
              <div className="p-12 text-center text-sm text-secondary">
                <BriefcaseBusiness className="mx-auto mb-4 text-slate-400" size={32} />
                {search ? "No openings match this search." : "No openings on this page."}
              </div>
            )}
            <Pagination {...data} onChange={changePage} />
          </section>}
    </>
  );
}
