import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Copy, Download, FileDown, FileText, Loader2, Maximize2, Minimize2, MoreHorizontal, NotebookPen, Pin, PinOff, Plus, Printer, Search, Trash2, X } from "lucide-react";
import { Page } from "../components/shell";
import { NotesEditor, plainText } from "../components/notes";
import { Button, Empty, IconBtn, MenuItem, PageHeader, Popover, cx, toast, useConfirm, useIsMobile } from "../components/ui";
import { TagChip } from "../components/pickers";
import { ensureTag } from "../lib/actions";
import { niceDate } from "../lib/dates";
import { uid, type Note } from "../lib/model";
import { downloadWord, fileName, save } from "../lib/note-export";
import { all, create, put, remove, restore, useColl } from "../lib/store";

// Notes: somewhere to jot things down. The body is the same Markdown the task notes use, so what
// you write here reads the same everywhere and exports as plain text.

const blank = (): Note => ({
  id: uid(), title: "", body: "", tags: [], pinned: false, color: "",
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
});

export const noteTitle = (n: Note) => n.title.trim() || n.body.split("\n").find(l => l.trim())?.replace(/^#+\s*/, "").slice(0, 80).trim() || "Untitled";

const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

export function NotesPage() {
  const notes = useColl("notes");
  const [params, setParams] = useSearchParams();
  const openId = params.get("note");
  const [q, setQ] = useState("");
  const [full, setFull] = useState(false);
  const mobile = useIsMobile();
  const confirm = useConfirm();

  const open = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set("note", id); else p.delete("note");
    setParams(p, { replace: !id });
  };

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return notes
      .filter(n => !needle || noteTitle(n).toLowerCase().includes(needle) || n.body.toLowerCase().includes(needle) || n.tags.some(t => t.includes(needle)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  }, [notes, q]);

  const note = openId ? notes.find(n => n.id === openId) : undefined;

  const add = () => {
    const n = create("notes", blank());
    open(n.id);
    return n;
  };

  // On a wide screen the list and the note sit side by side; on a phone one at a time.
  const showList = !mobile || !note;
  const showNote = !mobile || !!note;

  return (
    <Page wide>
      {!full && (
        <PageHeader title="Notes" sub={notes.length ? `${notes.length} note${notes.length === 1 ? "" : "s"}` : "Somewhere to jot things down."}>
          <Button size="sm" variant="primary" onClick={add}><Plus size={15} /> New note</Button>
        </PageHeader>
      )}

      <div className={cx("flex gap-5", full && "pt-2")}>
        {showList && !full && (
          <div className="w-full md:w-[300px] md:flex-none">
            <label className="relative mb-2 block">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
              <input className="field h-9 py-0 pl-9 text-sm" placeholder="Search notes" value={q} onChange={e => setQ(e.target.value)} />
            </label>
            {!shown.length ? (
              <Empty icon={<NotebookPen size={26} />} title={notes.length ? "Nothing matches" : "No notes yet"}>
                {notes.length ? "Try another word." : <>Press <b>New note</b> to start one.</>}
              </Empty>
            ) : (
              <div className="space-y-1 max-h-[calc(100vh-220px)] overflow-y-auto pr-1">
                {shown.map(n => (
                  <button key={n.id} onClick={() => open(n.id)}
                    className={cx("w-full rounded-xl border px-3 py-2 text-left transition-colors",
                      n.id === openId ? "border-border-strong bg-surface-2" : "border-border hover:bg-surface-2/60")}>
                    <div className="flex items-center gap-1.5">
                      {n.pinned && <Pin size={11} className="flex-none text-faint" />}
                      <span className="min-w-0 flex-1 truncate text-[14px]">{noteTitle(n)}</span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-faint">
                      {niceDate(n.updatedAt.slice(0, 10))}
                      {plainText(n.body) ? ` · ${plainText(n.body).slice(0, 60)}` : ""}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {showNote && (
          <div className="min-w-0 flex-1">
            {note ? <Editor key={note.id} note={note} full={full} onFull={setFull} onClose={() => open(null)} onDelete={async () => {
              if (!(await confirm({ title: `Delete “${noteTitle(note)}”?`, ok: "Delete", danger: true }))) return;
              remove("notes", note.id);
              open(null);
              toast("Deleted", { action: { label: "Undo", run: () => restore("notes", note.id) } });
            }} /> : (
              <div className="hidden md:grid h-[320px] place-items-center rounded-2xl border border-dashed border-border text-sm text-faint">
                Pick a note, or start a new one.
              </div>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}

function Editor({ note, full, onFull, onClose, onDelete }: { note: Note; full: boolean; onFull: (v: boolean) => void; onClose: () => void; onDelete: () => void }) {
  const [title, setTitle] = useState(note.title);
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setTitle(note.title); }, [note.id, note.title]);
  useEffect(() => { if (!note.title && !note.body) titleRef.current?.focus(); }, [note.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [busy, setBusy] = useState(false);
  const edit = (p: Partial<Note>) => put("notes", note.id, { ...p, updatedAt: new Date().toISOString() });

  /** A PDF comes from the browser's own print, which keeps the text real and the pictures sharp. */
  const printIt = () => {
    (document.activeElement as HTMLElement | null)?.blur();   // leave the editor, so the note prints formatted
    setTimeout(() => {
      document.body.dataset.print = "note";
      const done = () => { delete document.body.dataset.print; window.removeEventListener("afterprint", done); };
      window.addEventListener("afterprint", done);
      window.print();
      setTimeout(done, 1000);
    }, 120);
  };

  const word = async () => {
    setBusy(true);
    try { await downloadWord(noteTitle(note), note.body); }
    catch { toast("Couldn't build the Word document.", { tone: "error" }); }
    setBusy(false);
  };

  return (
    <div className={cx("print-note rounded-2xl border border-border bg-surface", full && "fixed inset-0 z-40 rounded-none border-0 overflow-y-auto")}>
      <div className="no-print flex items-center gap-1 border-b border-border px-3 py-2">
        <input ref={titleRef} className="min-w-0 flex-1 bg-transparent font-display text-[22px] outline-none placeholder:text-faint"
          placeholder="Title" value={title} onChange={e => setTitle(e.target.value)}
          onBlur={() => { if (title !== note.title) edit({ title: title.trim() }); }}
          onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
        <IconBtn label={note.pinned ? "Unpin" : "Pin to top"} onClick={() => edit({ pinned: !note.pinned })}>
          {note.pinned ? <PinOff size={16} /> : <Pin size={16} />}
        </IconBtn>
        <IconBtn label={full ? "Leave full screen" : "Full screen"} onClick={() => onFull(!full)}>{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</IconBtn>
        <Popover align="end" trigger={({ toggle }) => <IconBtn label="Note menu" onClick={toggle}><MoreHorizontal size={17} /></IconBtn>}>
          {close => <>
            <MenuItem icon={<Copy size={15} />} onClick={async () => {
              close();
              try { await navigator.clipboard.writeText(`${noteTitle(note)}\n\n${note.body}`); toast("Copied"); }
              catch { toast("Couldn't copy on this device.", { tone: "error" }); }
            }}>Copy as text</MenuItem>
            <MenuItem icon={busy ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />} onClick={() => { void word(); close(); }}>Download as Word</MenuItem>
            <MenuItem icon={<Printer size={15} />} onClick={() => { close(); printIt(); }}>Save as PDF or print</MenuItem>
            <MenuItem icon={<Download size={15} />} onClick={() => { downloadNote(note); close(); }}>Download as Markdown</MenuItem>
            <MenuItem icon={<FileText size={15} />} onClick={() => {
              const { id: _o, ...rest } = note; void _o;
              const copy = create("notes", { ...rest, id: uid(), title: `${noteTitle(note)} (copy)`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
              toast("Duplicated", { sub: noteTitle(copy) });
              close();
            }}>Duplicate</MenuItem>
            <MenuItem icon={<Trash2 size={15} />} danger onClick={() => { close(); onDelete(); }}>Delete note</MenuItem>
          </>}
        </Popover>
        <IconBtn label="Close" onClick={() => { onFull(false); onClose(); }}><X size={17} /></IconBtn>
      </div>

      <div className={cx("px-4 py-3", full && "mx-auto max-w-[820px]")}>
        <h1 className="mb-2 hidden font-display text-[26px] print:block">{noteTitle(note)}</h1>
        <div className="no-print mb-2 flex flex-wrap items-center gap-1.5">
          <TagChip value={note.tags} onChange={t => { t.forEach(ensureTag); edit({ tags: t }); }} />
          <span className="text-xs text-faint">{words(note.body)} word{words(note.body) === 1 ? "" : "s"} · edited {niceDate(note.updatedAt.slice(0, 10))}</span>
        </div>
        <NotesEditor key={note.id} value={note.body} onSave={v => edit({ body: v })} placeholder="Start writing…" />
      </div>
    </div>
  );
}

function downloadNote(note: Note) {
  const text = `# ${noteTitle(note)}\n\n${note.body}\n`;
  save(new Blob([text], { type: "text/markdown" }), `${fileName(noteTitle(note))}.md`);
}

/** For the search palette. */
export function searchNotes(needle: string): Note[] {
  const n = needle.trim().toLowerCase();
  if (!n) return [];
  return all("notes")
    .filter(x => noteTitle(x).toLowerCase().includes(n) || x.body.toLowerCase().includes(n))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 6);
}

