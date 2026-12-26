import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/UI/shadcn/dialog";
import api from "@/utils/Axios/AxiosInstance";

/** Fetch private files through the backend. Never send a resume to a remote viewer. */
export default function ProfilePreview({ profile, manager, onClose }) {
  const [content, setContent] = useState(null);
  const [error, setError] = useState(false);
  const slides = /\.pptx$/i.test(profile.fileName);

  useEffect(() => {
    const controller = new AbortController();
    const path = manager ? "/hiring-manager" : "/vendor";
    let url;
    api.get(`${path}/profiles/${profile.id}/preview`, {
      signal: controller.signal,
      timeout: 10000,
      params: slides ? { format: "text" } : undefined,
      responseType: slides ? "text" : "blob",
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (slides) setContent(data);
      else {
        url = URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
        setContent(url);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [profile.id, manager, slides]);

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="hiring max-h-[95dvh] w-[95vw] max-w-4xl grid-cols-[minmax(0,1fr)] overflow-y-auto rounded-xl">
        <DialogTitle className="break-all pr-7">{profile.fileName}</DialogTitle>
        <DialogDescription className="text-secondary">{slides ? "PowerPoint slide text" : "PDF preview"}</DialogDescription>
        {error ? <p role="alert">This preview is unavailable. Close it and try again.</p>
          : content == null ? <Loader2 className="mx-auto animate-spin" aria-label="Loading preview" />
          : slides ? <div className="max-h-[65dvh] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-accent p-4 text-sm leading-6">{content || "No slide text found."}</div>
          : <object type="application/pdf" aria-label={profile.fileName} data={content} className="h-[68dvh] w-full rounded-lg">
              <a href={content} download={profile.fileName} className="underline">Download PDF to view</a>
            </object>}
      </DialogContent>
    </Dialog>
  );
}
