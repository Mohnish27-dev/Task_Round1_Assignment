import { Check, Eye, FileText, Loader2, Sparkles, Trash2, X } from "lucide-react";
import { formatDate, percentage } from "@/utils/Hiring/hiringUtils";
import { panel, primary, secondary } from "./Controls";

const tags = {
  RECOMMENDED: ["Recommended", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"],
  BORDERLINE: ["Borderline", "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"],
  NOT_RECOMMENDED: ["Not recommended", "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"],
};

function Recommendation({ profile }) {
  const tag = tags[profile.badge];
  const failed = profile.recommendationState === "FAILED";
  return (
    <section className="my-4 rounded-xl bg-slate-50 p-4 text-sm dark:bg-slate-800/60">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="flex items-center gap-2 font-semibold">
          <Sparkles size={17} className="text-indigo-600 dark:text-indigo-300" />
          AI recommendation
        </h4>
        {tag && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tag[1]}`}>{tag[0]}</span>}
      </div>
      {tag ? (
        <>
          <p className="mt-3 break-words leading-6 text-secondary">{profile.recommendationReason}</p>
          <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 border-t border-border pt-3 text-xs text-secondary">
            {[
              ["Score", percentage(profile.recommendationScore)],
              ["Confidence", percentage(profile.recommendationConfidence)],
              ["Processing time", profile.recommendationLatencyMs == null ? "—" : `${profile.recommendationLatencyMs} ms`],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-primary">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-secondary" role="status">
          {failed ? "Recommendation unavailable. Review the profile manually."
            : <><Loader2 size={16} className="animate-spin" /> {profile.recommendationState === "PENDING" ? "Waiting for review…" : "Reviewing profile…"}</>}
        </p>
      )}
    </section>
  );
}

export default function ProfileCard({ profile, manager, onAction, onPreview, disabled }) {
  const pending = profile.status === "SUBMITTED";
  const status = { SUBMITTED: "Submitted", SHORTLISTED: "Shortlisted", REJECTED: "Rejected" }[profile.status];
  return (
    <article className={`${panel} p-4 sm:p-5`}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
            <FileText size={20} />
          </span>
          <div className="min-w-0">
            <h3 className="break-all text-sm font-semibold">{profile.fileName}</h3>
            <p className="mt-1 text-xs text-secondary">Uploaded {formatDate(profile.submittedAt)}</p>
          </div>
        </div>
        <span className="rounded-md bg-accent px-2 py-1 text-xs font-medium text-primary">{status}</span>
      </div>
      {manager && <Recommendation profile={profile} />}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <button className={`${secondary} mr-auto`} onClick={() => onPreview(profile)}>
          <Eye size={16} /> Preview
        </button>
        {manager && pending && (
          <>
            <button disabled={disabled} className={`${secondary} text-rose-700 dark:text-rose-300`} onClick={() => onAction("reject")}>
              <X size={16} /> Reject
            </button>
            <button disabled={disabled} className={primary} onClick={() => onAction("shortlist")}>
              <Check size={16} /> Shortlist
            </button>
          </>
        )}
        {!manager && pending && (
          <button disabled={disabled} className={`${secondary} text-rose-700 dark:text-rose-300`} onClick={() => onAction("delete")}>
            <Trash2 size={16} /> Delete
          </button>
        )}
      </div>
    </article>
  );
}
