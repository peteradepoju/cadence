import { useEffect, useState } from "react";
import { ImageOff, Loader2 } from "lucide-react";
import { fileBlob } from "../lib/sync";

// Showing a stored picture. The bytes may be on this device, or only in Drive, or not yet
// anywhere this device can reach — so every picture has three states, not one.

export type FileState = "loading" | "ready" | "missing";

/** The picture behind a stored file id, from this device or from Drive. */
export function useFileUrl(id: string | null, mime?: string): { url: string | null; state: FileState } {
  const [r, setR] = useState<{ url: string | null; state: FileState }>({ url: null, state: "loading" });
  useEffect(() => {
    if (!id) { setR({ url: null, state: "missing" }); return; }
    let url: string | null = null, live = true;
    setR({ url: null, state: "loading" });
    fileBlob(id).then(b => {
      if (!live) return;
      if (!b) { setR({ url: null, state: "missing" }); return; }
      // Drive sometimes hands back a file with no type; images need one to display.
      const typed = b.type && b.type !== "application/octet-stream" ? b : new Blob([b], { type: mime || "image/jpeg" });
      url = URL.createObjectURL(typed);
      setR({ url, state: "ready" });
    }).catch(() => live && setR({ url: null, state: "missing" }));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id, mime]);
  return r;
}

/** A picture inside a note. */
export function NoteImage({ id, alt, onOpen }: { id: string; alt: string; onOpen?: () => void }) {
  const { url, state } = useFileUrl(id);
  if (state === "loading") return <span className="inline-flex h-24 w-40 items-center justify-center rounded-lg bg-surface-2"><Loader2 size={16} className="animate-spin text-faint" /></span>;
  if (!url) {
    return (
      <span className="inline-flex flex-col items-center gap-1 rounded-lg border border-border bg-surface-2 px-4 py-3 text-[11px] text-faint">
        <ImageOff size={16} />{alt || "Picture"} · not on this device yet
      </span>
    );
  }
  return <img src={url} alt={alt} onClick={onOpen} className="my-1 max-h-[480px] max-w-full rounded-lg border border-border" loading="lazy" />;
}
