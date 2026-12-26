"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowLeft, Files, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle,
} from "@/components/UI/shadcn/dialog";
import useHiring from "@/hooks/Hiring/useHiring";
import { experience, formatDate } from "@/utils/Hiring/hiringUtils";
import { button, LoadingRows, LoadError, panel, Pagination, primary, secondary, StaleNotice } from "./Controls";
import ProfileCard from "./ProfileCard";
import ProfilePreview from "./ProfilePreview";
import UploadProfiles from "./UploadProfiles";
import VirtualRows from "./VirtualRows";

const actions = {
  shortlist: ["Shortlist", "Profile shortlisted"],
  reject: ["Reject", "Profile rejected"],
  delete: ["Delete", "Profile deleted"],
};

function Summary({ opening }) {
  const status = { OPEN: "Open", ON_HOLD: "On hold", CLOSED: "Closed" }[opening.status];
  const details = [
    ["Location", opening.location],
    ["Contract type", opening.contractType],
    ["Experience", experience(opening)],
    ["Hiring manager", opening.hiringManagerName],
    ["Posted date", formatDate(opening.postedDate)],
    ["Expected completion", opening.expectedCompletionDate && formatDate(opening.expectedCompletionDate)],
    ["Action date", opening.actionDate && formatDate(opening.actionDate)],
  ];

  return (
    <aside className={`${panel} min-w-0 p-5 sm:p-6`}>
      <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${opening.status === "OPEN" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-accent"}`}>{status}</span>
      <h1 className="mt-3 break-words text-2xl font-semibold tracking-tight">{opening.title}</h1>
      {opening.description && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-secondary">{opening.description}</p>}
      <dl className="my-6 space-y-4 border-t border-border pt-5 text-sm">
        {details.filter(([, value]) => value).map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-2">
            <dt className="text-secondary">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {opening.requiredSkills.length > 0 && <>
        <h2 className="mb-3 border-t border-border pt-5 text-sm font-semibold">Required skills</h2>
        <div className="flex flex-wrap gap-2">
          {opening.requiredSkills.map(skill => <span key={skill} className="break-words rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium">{skill}</span>)}
        </div>
      </>}
    </aside>
  );
}

export default function OpeningDetails({ id, base, manager }) {
  // The list passes its page and search along, so going back restores them.
  const list = useSearchParams().toString();
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState(null);
  const [change, setChange] = useState(null);
  const endpoint = `${base}/${encodeURIComponent(id)}${manager ? "/profiles" : ""}`;
  const {
    data, error, refresh, isLoading, submit, saving, decide, saveError, dismissError,
  } = useHiring(`${endpoint}?page=${page}&limit=100`);

  // If the opening closes during an upload, keep the panel so its error stays readable.
  const accepting = useRef(false);
  if (data?.opening.status === "OPEN") accepting.current = true;

  async function upload(files) {
    try {
      await submit(id, files);
    } catch (message) {
      // It may have been saved anyway. Stay on this page to keep the chosen files.
      refresh();
      throw message;
    }
    if (page === 1) refresh();
    else setPage(1);
  }

  async function confirm() {
    try {
      await decide(change.profile.id, change.action);
      toast.success(actions[change.action][1]);
      setChange(null);
      if (change.action === "delete" && data.profiles.length === 1 && page > 1) setPage(page - 1);
    } catch {
      // The dialog presents the API's error and stays open for retry.
    }
  }

  return (
    <>
      <Link href={list ? `${base}?${list}` : base} className="mb-6 inline-flex items-center gap-2 text-sm font-medium text-secondary hover:text-indigo-600">
        <ArrowLeft size={16} /> Back to openings
      </Link>
      {error && data && <StaleNotice message={error} />}
      {error && !data ? <LoadError retry={refresh} message={error} />
        : !data ? <LoadingRows />
        : <div className="grid items-start gap-6 lg:grid-cols-[minmax(320px,0.85fr)_minmax(0,1.65fr)]">
            <Summary opening={data.opening} />
            <div className="min-w-0">
              {!manager && accepting.current && (
                <div className="mb-6"><UploadProfiles onSubmit={upload} saving={saving} /></div>
              )}
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-semibold">{manager ? "Candidate profiles" : "My submissions"} <span className="ml-1 text-secondary">({data.total})</span></h2>
                <button aria-label="Refresh profiles" disabled={isLoading || saving} title="Refresh profiles" className="rounded-lg p-2 text-secondary hover:bg-accent" onClick={refresh}>
                  <RefreshCw size={17} className={isLoading ? "animate-spin" : ""} />
                </button>
              </div>
              {!data.profiles.length && <div className={`${panel} p-10 text-center text-sm text-secondary`}>
                <Files className="mx-auto mb-3 text-slate-400" size={30} />
                {manager ? "No profiles have been submitted yet." : "You haven’t submitted any profiles yet."}
              </div>}
              <VirtualRows rows={data.profiles} estimate={manager ? 330 : 150}>
                {profile => <div className="pb-4" key={profile.id}>
                  <ProfileCard profile={profile} manager={manager} disabled={saving}
                    onPreview={setPreview} onAction={action => { dismissError(); setChange({ profile, action }); }} />
                </div>}
              </VirtualRows>
              <Pagination {...data} onChange={setPage} />
            </div>
          </div>}
      {preview && <ProfilePreview profile={preview} manager={manager} onClose={() => setPreview(null)} />}
      {change && (
        <Dialog open onOpenChange={open => { if (!open && !saving) setChange(null); }}>
          <DialogContent className="hiring w-[92vw] rounded-xl">
            <DialogTitle>{actions[change.action][0]} this profile?</DialogTitle>
            <DialogDescription className="break-all text-secondary">
              {change.profile.fileName}
            </DialogDescription>
            <p className="text-sm">{manager ? "This decision is final." : "This will remove the profile from the hiring manager’s review queue."}</p>
            {saveError && <p className="text-sm text-rose-600 dark:text-rose-300" role="alert">{saveError}</p>}
            <DialogFooter className="gap-2">
              <button disabled={saving} className={secondary} onClick={() => setChange(null)}>Cancel</button>
              <button disabled={saving} onClick={confirm}
                className={change.action === "shortlist" ? primary : `${button} bg-rose-600 text-white hover:bg-rose-700`}>
                {saving ? "Saving…" : actions[change.action][0]}
              </button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
