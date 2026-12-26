import { useState } from "react";
import { useDropzone } from "react-dropzone";
import { CloudUpload, FileText, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { panel, primary } from "./Controls";

const accept = {
  "application/pdf": [".pdf"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
};

/** Keep files local until the user explicitly submits the complete batch. */
export default function UploadProfiles({ onSubmit, saving }) {
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");

  function addFiles(accepted, rejected) {
    if (rejected.length) {
      setError("Choose non-empty PDF or PPTX files up to 5 MiB each.");
      return;
    }
    const next = [...files, ...accepted];
    if (next.length > 5) {
      setError("Submit up to five profiles at a time.");
      return;
    }
    if (next.some(file => file.name.length > 180 || !/^[^./\\\p{C}][^/\\\p{C}]*\.(pdf|pptx)$/iu.test(file.name))) {
      setError("Choose PDF or PPTX files with valid names up to 180 characters.");
      return;
    }
    setFiles(next);
    setError("");
  }

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept, minSize: 1, maxSize: 5 * 1024 * 1024, disabled: saving, onDrop: addFiles,
  });

  async function submit() {
    setError("");
    try {
      await onSubmit(files);
      toast.success(files.length === 1 ? "Profile submitted" : `${files.length} profiles submitted`);
      setFiles([]);
    } catch (message) {
      setError(message || "Could not submit profiles. Please try again.");
    }
  }

  return (
    <section className={`${panel} p-5 sm:p-6`}>
      <h2 className="mb-4 text-lg font-semibold">Upload profiles</h2>
      <div {...getRootProps({
        role: "button", "aria-label": "Choose candidate profiles",
        className: `flex flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-center transition-colors ${saving ? "opacity-60" : "cursor-pointer hover:border-indigo-500"} ${isDragActive ? "border-indigo-600 bg-indigo-100 dark:bg-indigo-950" : "border-slate-300 bg-slate-50 dark:border-slate-600 dark:bg-slate-800/60"}`,
      })}>
        <input {...getInputProps()} />
        <CloudUpload className="mb-1 text-indigo-600 dark:text-indigo-300" size={30} />
        <p className="text-sm font-medium">{isDragActive ? "Drop files here" : <>Drag and drop or <span className="text-indigo-700 dark:text-indigo-300">browse files</span></>}</p>
        <p className="text-xs text-secondary">PDF or PPTX · Up to 5 files · 5 MiB each</p>
      </div>
      {files.map((file, index) => (
        <div key={index} className="mt-2 flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
          <FileText size={17} className="shrink-0 text-secondary" />
          <span className="min-w-0 break-all">{file.name}</span>
          <span className="ml-auto shrink-0 text-xs text-secondary">{Math.ceil(file.size / 1024)} KiB</span>
          <button className="rounded p-1 hover:bg-accent" disabled={saving} aria-label={`Remove ${file.name}`}
            onClick={() => { setFiles(files.filter(item => item !== file)); setError(""); }}>
            <X size={16} />
          </button>
        </div>
      ))}
      {error && <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {files.length > 0 && (
        <div className="mt-4 flex justify-end">
          <button className={primary} disabled={saving} onClick={submit}>
            {saving && <Loader2 size={16} className="animate-spin" />}
            {saving ? "Submitting…" : files.length === 1 ? "Submit profile" : `Submit ${files.length} profiles`}
          </button>
        </div>
      )}
    </section>
  );
}
