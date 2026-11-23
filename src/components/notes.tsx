import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Baseline, Bold, CaseSensitive, ImagePlus, Italic, Underline, Highlighter, Strikethrough, Heading, List, ListOrdered, ListChecks, Quote, Link2, Code, Table, Pencil, Eye } from "lucide-react";
import { Popover } from "./ui";
import { NoteImage } from "./image";
import { imagesIn, storeImage, TooBig } from "../lib/images";
import { cx } from "./ui";

// Task notes: plain Markdown underneath (so they stay readable in Google Tasks and in exports),
// shown formatted, with a small toolbar for bullets, numbering, checklists and so on.

// Colour and size live in a span written [like this]{red large}, and alignment in a ::: block.
// Both are put in by the toolbar, so nothing has to be typed by hand, and both survive as plain
// text: a note still reads sensibly in an export or anywhere Markdown is shown.
export const INK = ["red", "orange", "amber", "green", "teal", "blue", "purple", "pink", "grey"] as const;
export const SIZES = ["small", "large", "huge"] as const;
export type Ink = (typeof INK)[number];
export type Size = (typeof SIZES)[number];
const SIZE_EM: Record<Size, string> = { small: "0.85em", large: "1.28em", huge: "1.6em" };
export type Align = "left" | "center" | "right" | "justify";

// ── Rendering ──────────────────────────────────────────────────────────────
const SAFE_URL = /^(https?:\/\/|mailto:|tel:)/i;

/** A stretch of text with whatever marks apply to it. */
export interface Run {
  text: string;
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; mark?: boolean; code?: boolean;
  href?: string; ink?: Ink; size?: Size;
}

const INLINE_RE = /(`[^`]+`)|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(__([^_]+)__)|(~~([^~]+)~~)|(\+\+([^+]+)\+\+)|(==([^=]+)==)|(\*([^*\s][^*]*)\*)|(\b_([^_\s][^_]*)_\b)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|(\[([^\]]+)\]\{([a-z0-9 ,]+)\})/g;

/**
 * Reads a line into runs. One reader, used both by what you see on screen and by what a Word
 * document or a printed page is built from, so the three can't drift apart.
 */
export function inlineRuns(text: string, carry: Omit<Run, "text"> = {}): Run[] {
  const out: Run[] = [];
  const re = new RegExp(INLINE_RE.source, "g");
  const add = (t: string, extra: Omit<Run, "text"> = {}) => { if (t) out.push({ ...carry, ...extra, text: t }); };
  const nest = (t: string, extra: Omit<Run, "text">) => out.push(...inlineRuns(t, { ...carry, ...extra }));
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) add(text.slice(last, m.index));
    if (m[1]) add(m[1].slice(1, -1), { code: true });
    else if (m[2]) { if (SAFE_URL.test(m[4])) nest(m[3], { href: m[4] }); else add(m[0]); }
    else if (m[5]) nest(m[6], { bold: true });
    else if (m[7]) nest(m[8], { bold: true });
    else if (m[9]) nest(m[10], { strike: true });
    else if (m[11]) nest(m[12], { underline: true });
    else if (m[13]) nest(m[14], { mark: true });
    else if (m[15]) nest(m[16], { italic: true });
    else if (m[17]) nest(m[18], { italic: true });
    else if (m[19]) add(m[19], { href: m[19] });
    else if (m[20]) {
      const parts = m[22].toLowerCase().split(/[\s,]+/).filter(Boolean);
      const extra: Omit<Run, "text"> = {};
      for (const t of parts) {
        if ((INK as readonly string[]).includes(t)) extra.ink = t as Ink;
        else if ((SIZES as readonly string[]).includes(t)) extra.size = t as Size;
      }
      nest(m[21], extra);
    }
    last = re.lastIndex;
  }
  if (last < text.length) add(text.slice(last));
  return out;
}

function inline(text: string, key = "i"): ReactNode[] {
  return inlineRuns(text).map((r, n) => {
    const style: React.CSSProperties = {};
    if (r.ink) style.color = `var(--ink-${r.ink})`;
    if (r.size) style.fontSize = SIZE_EM[r.size];
    let node: ReactNode = r.text;
    if (r.code) node = <code className="rounded bg-surface-2 px-1 font-mono text-[0.9em]">{node}</code>;
    if (r.bold) node = <strong>{node}</strong>;
    if (r.italic) node = <em>{node}</em>;
    if (r.strike) node = <s>{node}</s>;
    if (r.underline) node = <u>{node}</u>;
    if (r.mark) node = <mark className="rounded bg-[var(--warning)]/35 px-0.5 text-fg">{node}</mark>;
    if (r.href) node = <a href={r.href} target="_blank" rel="noreferrer" className="text-accent-strong underline underline-offset-2 break-all">{node}</a>;
    const hasStyle = Object.keys(style).length > 0;
    return <span key={`${key}-${n}`} style={hasStyle ? style : undefined}>{node}</span>;
  });
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(\[( |x|X)\]\s+)?(.*)$/;

/** Renders Markdown notes. `onToggle(line)` makes checklist boxes tickable. */
export function Markdown({ text, onToggle, from = 0 }: { text: string; onToggle?: (line: number) => void; from?: number }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      blocks.push(<pre key={i} className="rounded-lg bg-surface-2 p-3 font-mono text-[13px] overflow-x-auto whitespace-pre">{body.join("\n")}</pre>);
      continue;
    }
    const img = line.match(/^!\[([^\]]*)\]\(file:([a-z0-9]+)\)\s*$/i);
    if (img) { blocks.push(<NoteImage key={i} id={img[2]} alt={img[1]} />); i++; continue; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const cls = h[1].length === 1 ? "font-display text-[22px]" : h[1].length === 2 ? "font-display text-[19px]" : "font-semibold";
      blocks.push(<div key={i} className={cx(cls, "mt-1")}>{inline(h[2], `h${i}`)}</div>);
      i++; continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { blocks.push(<hr key={i} className="border-border my-1" />); i++; continue; }
    // ::: center … ::: — a run of lines that sit to one side.
    const al = line.match(/^:::\s*(left|center|right|justify)\s*$/i);
    if (al) {
      const startLine = i;
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^:::\s*$/.test(lines[i])) body.push(lines[i++]);
      i++; // the closing :::
      blocks.push(
        <div key={startLine} style={{ textAlign: al[1].toLowerCase() as Align }}>
          <Markdown text={body.join("\n")} from={from + startLine + 1} onToggle={onToggle && (l => onToggle(l + startLine + 1))} />
        </div>,
      );
      continue;
    }
    // A table: a header row, a row of dashes, then the body.
    if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1]) && /\|/.test(lines[i + 1])) {
      const cells = (l: string) => l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map(c => c.trim());
      const head = cells(line);
      const align: ("left" | "center" | "right")[] = cells(lines[i + 1]).map(c => (/^:-+:$/.test(c) ? "center" : /-+:$/.test(c) ? "right" : "left"));
      i += 2;
      const body: string[][] = [];
      while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) body.push(cells(lines[i++]));
      blocks.push(
        <div key={i} className="overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            <thead><tr>{head.map((h, k) => <th key={k} style={{ textAlign: align[k] ?? "left" }} className="border border-border bg-surface-2 px-2 py-1 font-medium">{inline(h, `th${i}-${k}`)}</th>)}</tr></thead>
            <tbody>{body.map((row, r) => <tr key={r}>{head.map((_, k) => <td key={k} style={{ textAlign: align[k] ?? "left" }} className="border border-border px-2 py-1 align-top">{inline(row[k] ?? "", `td${i}-${r}-${k}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push(<blockquote key={i} className="border-l-2 border-border-strong pl-3 text-muted">{body.map((b, k) => <div key={k}>{inline(b, `q${i}-${k}`)}</div>)}</blockquote>);
      continue;
    }
    if (LIST.test(line)) {
      const items: { indent: number; ordered: boolean; check: null | boolean; text: string; line: number }[] = [];
      while (i < lines.length && LIST.test(lines[i])) {
        const m = lines[i].match(LIST)!;
        items.push({ indent: Math.floor(m[1].replace(/\t/g, "  ").length / 2), ordered: /\d/.test(m[2]), check: m[3] ? m[4].toLowerCase() === "x" : null, text: m[5], line: i });
        i++;
      }
      let num = 0;
      blocks.push(
        <div key={i} className="space-y-0.5">
          {items.map(it => {
            if (it.ordered && it.indent === 0) num++;
            return (
              <div key={it.line} className="flex items-start gap-2" style={{ paddingLeft: it.indent * 20 }}>
                {it.check !== null ? (
                  <input type="checkbox" checked={it.check} disabled={!onToggle} onChange={() => onToggle?.(it.line)} onClick={e => e.stopPropagation()}
                    className="mt-[5px] size-4 flex-none accent-[var(--accent)] cursor-pointer" />
                ) : it.ordered ? <span className="min-w-[1.2em] text-muted tabular">{it.indent === 0 ? num : "•"}.</span>
                  : <span className="mt-[9px] size-1.5 flex-none rounded-full bg-fg/60" />}
                <span className={cx("min-w-0", it.check && "line-through text-muted")}>{inline(it.text, `l${it.line}`)}</span>
              </div>
            );
          })}
        </div>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && !/^(#{1,3}\s|>|```|-{3,}\s*$)/.test(lines[i])
           && !/^:::/.test(lines[i])
           && !/^!\[[^\]]*\]\(file:[a-z0-9]+\)\s*$/i.test(lines[i])
           && !(/\|/.test(lines[i]) && i + 1 < lines.length && /\|/.test(lines[i + 1]) && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1]))) para.push(lines[i++]);
    blocks.push(<p key={i} className="whitespace-pre-wrap break-words">{para.map((p, k) => <span key={k}>{k > 0 && "\n"}{inline(p, `p${i}-${k}`)}</span>)}</p>);
  }
  return <div className="space-y-2 text-[15px] leading-relaxed">{blocks}</div>;
}

/** The words of a note without its formatting, for previews and searching. */
export function plainText(text: string): string {
  return text
    .split("\n")
    .filter(l => !/^:::/.test(l.trim()))                        // alignment fences
    .map(l => l.replace(/^!\[([^\]]*)\]\(file:[a-z0-9]+\)\s*$/i, (_m, alt) => alt || "Picture"))
    // Line markers have to go line by line, before anything is joined up.
    .map(l => l
      .replace(/^\s*[-*+]\s+\[( |x|X)\]\s+/, "")                // checkboxes
      .replace(/^\s*([-*+]|\d+[.)])\s+/, "")                     // bullets and numbers
      .replace(/^\s*#{1,6}\s+/, "")                             // headings
      .replace(/^\s*>\s?/, "")                                  // quotes
      .replace(/^\s*\|/, "").replace(/\|\s*$/, ""))              // table edges
    .join(" ")
    .replace(/\[([^\]]+)\]\{[a-z0-9 ,]+\}/gi, "$1")             // colour and size spans
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")                    // links keep their words
    .replace(/[*`~+=|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Ticks or unticks the checklist item on a given line. */
export function toggleCheck(text: string, line: number): string {
  const lines = text.split("\n");
  lines[line] = lines[line].replace(/\[( |x|X)\]/, m => (m === "[ ]" ? "[x]" : "[ ]"));
  return lines.join("\n");
}

// ── Editing ────────────────────────────────────────────────────────────────
type Act = "bold" | "italic" | "underline" | "mark" | "strike" | "code" | "h" | "ul" | "ol" | "check" | "quote" | "link" | "table" | "ink" | "size" | "align";

/**
 * Puts a colour or a size on the selection.
 *
 * Applying one when the other is already there changes the span in place rather than wrapping it
 * again, so picking red and then large gives one span and not two nested ones. Picking "none"
 * takes that part off, and takes the whole span away once nothing is left.
 */
function styleSpan(value: string, start: number, end: number, kind: "ink" | "size", token: string) {
  const vocab: readonly string[] = kind === "ink" ? INK : SIZES;
  // Is the selection already inside [ … ]{ … }?
  const before = value.lastIndexOf("[", start);
  const after = value.indexOf("]{", end - 1);
  let open = -1, close = -1, tokens = "", inner = "";
  if (before >= 0 && after >= 0) {
    const shut = value.indexOf("}", after);
    const body = value.slice(before + 1, after);
    if (shut > 0 && !body.includes("]") && value.slice(before + 1, after).includes(value.slice(start, end))) {
      open = before; close = shut; inner = body; tokens = value.slice(after + 2, shut);
    }
  }
  const sel = open >= 0 ? inner : value.slice(start, end) || "text";
  const kept = (open >= 0 ? tokens.toLowerCase().split(/[\s,]+/).filter(Boolean) : []).filter(t => !vocab.includes(t));
  const next = token === "none" ? kept : [...kept, token];
  const from = open >= 0 ? open : start;
  const to = open >= 0 ? close + 1 : end;
  const text = next.length ? `[${sel}]{${next.join(" ")}}` : sel;
  const at = next.length ? from + 1 : from;
  return { value: value.slice(0, from) + text + value.slice(to), start: at, end: at + sel.length };
}

/** Wraps the selected lines in a ::: block, swaps the side, or takes the block off again. */
function alignBlock(value: string, start: number, end: number, side: string) {
  const lines = value.split("\n");
  const lineAt = (pos: number) => value.slice(0, pos).split("\n").length - 1;
  let a = lineAt(start), b = lineAt(end);
  // Already inside a block? Find its fences.
  let open = -1;
  for (let i = a; i >= 0; i--) {
    if (/^:::\s*$/.test(lines[i])) break;
    if (/^:::\s*(left|center|right|justify)\s*$/i.test(lines[i])) { open = i; break; }
  }
  let close = -1;
  if (open >= 0) for (let i = Math.max(b, open + 1); i < lines.length; i++) if (/^:::\s*$/.test(lines[i])) { close = i; break; }

  let out: string[];
  if (open >= 0 && close >= 0) {
    const body = lines.slice(open + 1, close);
    out = side === "left"
      ? [...lines.slice(0, open), ...body, ...lines.slice(close + 1)]            // off again
      : [...lines.slice(0, open), `::: ${side}`, ...body, ":::", ...lines.slice(close + 1)];
  } else {
    if (side === "left") return { value, start, end };
    while (a > 0 && lines[a].trim() && lines[a - 1].trim()) a--;                  // take the whole paragraph
    while (b < lines.length - 1 && lines[b].trim() && lines[b + 1].trim()) b++;
    out = [...lines.slice(0, a), `::: ${side}`, ...lines.slice(a, b + 1), ":::", ...lines.slice(b + 1)];
  }
  const text = out.join("\n");
  const pos = Math.min(start + (text.length - value.length > 0 ? side.length + 5 : 0), text.length);
  return { value: text, start: pos, end: pos };
}

export function applyFormat(value: string, start: number, end: number, act: Act, arg = ""): { value: string; start: number; end: number } {
  if (act === "ink" || act === "size") return styleSpan(value, start, end, act, arg);
  if (act === "align") return alignBlock(value, start, end, arg || "left");
  const wrap = (l: string, r = l, placeholder = "text") => {
    const sel = value.slice(start, end) || placeholder;
    const next = value.slice(0, start) + l + sel + r + value.slice(end);
    return { value: next, start: start + l.length, end: start + l.length + sel.length };
  };
  if (act === "bold") return wrap("**");
  if (act === "italic") return wrap("*");
  if (act === "strike") return wrap("~~");
  if (act === "underline") return wrap("++");
  if (act === "mark") return wrap("==");
  if (act === "table") {
    const ls0 = value.lastIndexOf("\n", start - 1) + 1;
    const lead = start > ls0 || !value.slice(ls0, start).trim() ? "" : "\n";
    const t = `${lead}\n| Column | Column |\n| --- | --- |\n|  |  |\n`;
    return { value: value.slice(0, start) + t + value.slice(end), start: start + t.indexOf("Column"), end: start + t.indexOf("Column") + 6 };
  }
  if (act === "code") return wrap("`");
  if (act === "link") {
    const sel = value.slice(start, end) || "link";
    const next = value.slice(0, start) + `[${sel}](https://)` + value.slice(end);
    const urlAt = start + sel.length + 3;
    return { value: next, start: urlAt, end: urlAt + 8 };
  }
  // line formats apply to every selected line
  const ls = value.lastIndexOf("\n", start - 1) + 1;
  let le = value.indexOf("\n", end); if (le < 0) le = value.length;
  const block = value.slice(ls, le).split("\n");
  const strip = (l: string) => l.replace(/^(\s*)([-*+]\s+\[( |x|X)\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?|#{1,3}\s+)/, "$1");
  const has = (l: string) => act === "ul" ? /^\s*[-*+]\s+(?!\[)/.test(l) : act === "ol" ? /^\s*\d+[.)]\s+/.test(l) : act === "check" ? /^\s*[-*+]\s+\[( |x|X)\]/.test(l) : act === "quote" ? /^>\s?/.test(l) : /^#{1,3}\s/.test(l);
  const allHave = block.every(l => !l.trim() || has(l));
  const out = block.map((l, k) => {
    if (!l.trim() && block.length > 1) return l;
    const base = strip(l);
    if (allHave) return base;
    const ind = base.match(/^\s*/)![0], rest = base.slice(ind.length);
    return ind + (act === "ul" ? "- " : act === "ol" ? `${k + 1}. ` : act === "check" ? "- [ ] " : act === "quote" ? "> " : "## ") + rest;
  }).join("\n");
  const next = value.slice(0, ls) + out + value.slice(le);
  return { value: next, start: ls + out.length, end: ls + out.length };
}

/** On Enter inside a list, start the next item (or end the list on an empty item). */
export function continueList(value: string, pos: number): { value: string; pos: number } | null {
  const ls = value.lastIndexOf("\n", pos - 1) + 1;
  const line = value.slice(ls, pos);
  const m = line.match(/^(\s*)([-*+]\s+\[( |x|X)\]\s+|[-*+]\s+|(\d+)([.)])\s+|>\s?)(.*)$/);
  if (!m) return null;
  if (!m[6].trim()) { // empty item: end the list
    const next = value.slice(0, ls) + value.slice(pos);
    return { value: next, pos: ls };
  }
  const marker = m[4] ? `${Number(m[4]) + 1}${m[5]} ` : /\[/.test(m[2]) ? "- [ ] " : m[2].startsWith(">") ? "> " : m[2];
  const ins = "\n" + m[1] + marker;
  return { value: value.slice(0, pos) + ins + value.slice(pos), pos: pos + ins.length };
}

const TOOLS: { act: Act; icon: ReactNode; label: string; key?: string }[] = [
  { act: "bold", icon: <Bold size={15} />, label: "Bold (Ctrl+B)", key: "b" },
  { act: "italic", icon: <Italic size={15} />, label: "Italic (Ctrl+I)", key: "i" },
  { act: "underline", icon: <Underline size={15} />, label: "Underline (Ctrl+U)", key: "u" },
  { act: "mark", icon: <Highlighter size={15} />, label: "Highlight" },
  { act: "strike", icon: <Strikethrough size={15} />, label: "Strike through" },
  { act: "h", icon: <Heading size={15} />, label: "Heading" },
  { act: "ul", icon: <List size={15} />, label: "Bullet list" },
  { act: "ol", icon: <ListOrdered size={15} />, label: "Numbered list" },
  { act: "check", icon: <ListChecks size={15} />, label: "Checklist" },
  { act: "quote", icon: <Quote size={15} />, label: "Quote" },
  { act: "code", icon: <Code size={15} />, label: "Code" },
  { act: "link", icon: <Link2 size={15} />, label: "Link (Ctrl+K)", key: "k" },
  { act: "table", icon: <Table size={15} />, label: "Table" },
];

/** The notes box: formatted when you're reading it, a Markdown editor with a toolbar when you're writing. */
export function NotesEditor({ value, onSave, placeholder = "Notes, links, details…" }: { value: string; onSave: (v: string) => void; placeholder?: string }) {
  const [editing, setEditing] = useState(!value.trim());
  const [text, setText] = useState(value);
  const [note, setNote] = useState("");
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<{ start: number; end: number } | null>(null);
  useEffect(() => { if (document.activeElement !== ref.current) setText(value); }, [value]);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    el.style.height = "auto"; el.style.height = Math.max(110, el.scrollHeight + 2) + "px";
    if (pending.current) { el.setSelectionRange(pending.current.start, pending.current.end); pending.current = null; }
  }, [text, editing]);
  const save = (v = text) => { if (v !== value) onSave(v); };

  /** Puts each picture on its own line where the cursor is. */
  const addImages = async (files: File[]) => {
    const el = ref.current;
    if (!files.length || !el) return;
    let at = el.selectionStart, body = text;
    for (const f of files) {
      try {
        const { id, name } = await storeImage(f);
        const before = body.slice(0, at);
        const lead = !before || before.endsWith("\n") ? "" : "\n";
        const mark = `${lead}![${name}](file:${id})\n`;
        body = before + mark + body.slice(at);
        at += mark.length;
      } catch (e) {
        setNote(e instanceof TooBig ? e.message : "That picture couldn't be added.");
        setTimeout(() => setNote(""), 4000);
      }
    }
    pending.current = { start: at, end: at };
    setText(body);
    save(body);
    el.focus();
  };

  const run = (act: Act, arg = "") => {
    const el = ref.current; if (!el) return;
    const r = applyFormat(text, el.selectionStart, el.selectionEnd, act, arg);
    pending.current = { start: r.start, end: r.end };
    setText(r.value);
    el.focus();
  };

  if (!editing) {
    return (
      <div className="group relative rounded-xl bg-surface-2/60 p-3 min-h-16 cursor-text" onClick={e => { if (!(e.target as HTMLElement).closest("a,input")) { setEditing(true); setTimeout(() => ref.current?.focus(), 0); } }}>
        {text.trim() ? <Markdown text={text} onToggle={line => { const v = toggleCheck(text, line); setText(v); save(v); }} /> : <span className="text-faint">{placeholder}</span>}
        <span className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 text-faint"><Pencil size={14} /></span>
      </div>
    );
  }
  return (
    <div className={cx("rounded-xl border bg-surface focus-within:border-border-strong", over ? "border-accent" : "border-border")}>
      <div className="flex flex-wrap items-center gap-0.5 border-b border-border px-1.5 py-1">
        {TOOLS.map(t => (
          <button key={t.act} type="button" title={t.label} aria-label={t.label} onMouseDown={e => e.preventDefault()} onClick={() => run(t.act)}
            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">{t.icon}</button>
        ))}
        <Popover align="start" trigger={({ toggle }) => (
          <button type="button" title="Text colour" aria-label="Text colour" onMouseDown={e => e.preventDefault()} onClick={toggle}
            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"><Baseline size={15} /></button>
        )}>
          {close => (
            <div className="w-[196px] p-2">
              <div className="eyebrow mb-1.5">Text colour</div>
              <div className="flex flex-wrap gap-1.5">
                <button title="Default" onMouseDown={e => e.preventDefault()} onClick={() => { run("ink", "none"); close(); }}
                  className="grid size-7 place-items-center rounded-full border border-border text-[11px] text-muted hover:border-border-strong">A</button>
                {INK.map(c => (
                  <button key={c} title={c[0].toUpperCase() + c.slice(1)} aria-label={c} onMouseDown={e => e.preventDefault()} onClick={() => { run("ink", c); close(); }}
                    className="size-7 rounded-full border border-border hover:border-border-strong" style={{ background: `var(--ink-${c})` }} />
                ))}
              </div>
            </div>
          )}
        </Popover>

        <Popover align="start" trigger={({ toggle }) => (
          <button type="button" title="Text size" aria-label="Text size" onMouseDown={e => e.preventDefault()} onClick={toggle}
            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"><CaseSensitive size={16} /></button>
        )}>
          {close => (
            <div className="w-[160px]">
              {([["none", "Normal"], ["small", "Small"], ["large", "Large"], ["huge", "Huge"]] as const).map(([v, label]) => (
                <button key={v} onMouseDown={e => e.preventDefault()} onClick={() => { run("size", v); close(); }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-2"
                  style={{ fontSize: v === "none" ? "15px" : v === "small" ? "12px" : v === "large" ? "19px" : "23px" }}>{label}</button>
              ))}
            </div>
          )}
        </Popover>

        <label title="Insert a picture" aria-label="Insert a picture"
          className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
          <ImagePlus size={15} />
          <input type="file" accept="image/*" multiple className="hidden"
            onChange={e => { void addImages(imagesIn(e.target.files)); e.target.value = ""; }} />
        </label>

        {([["left", AlignLeft, "Align left"], ["center", AlignCenter, "Centre"], ["right", AlignRight, "Align right"], ["justify", AlignJustify, "Justify"]] as const).map(([v, Icon, label]) => (
          <button key={v} type="button" title={label} aria-label={label} onMouseDown={e => e.preventDefault()} onClick={() => run("align", v)}
            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"><Icon size={15} /></button>
        ))}

        <div className="flex-1" />
        <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { save(); setEditing(false); }}
          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-[13px] text-muted hover:bg-surface-2 hover:text-fg"><Eye size={14} /> Preview</button>
      </div>
      <textarea ref={ref} value={text} placeholder={placeholder}
        onChange={e => setText(e.target.value)}
        onPaste={e => { const f = imagesIn(e.clipboardData?.files); if (f.length) { e.preventDefault(); void addImages(f); } }}
        onDragOver={e => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={e => { const f = imagesIn(e.dataTransfer?.files); setOver(false); if (f.length) { e.preventDefault(); void addImages(f); } }}
        onBlur={() => { save(); if (text.trim()) setEditing(false); }}
        onKeyDown={e => {
          const el = e.currentTarget;
          if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
            const t = TOOLS.find(x => x.key === e.key.toLowerCase());
            if (t) { e.preventDefault(); run(t.act); return; }
          }
          if (e.key === "Enter" && !e.shiftKey && el.selectionStart === el.selectionEnd) {
            const r = continueList(text, el.selectionStart);
            if (r) { e.preventDefault(); pending.current = { start: r.pos, end: r.pos }; setText(r.value); }
          }
          if (e.key === "Tab" && /^\s*([-*+]|\d+[.)])\s/.test(text.slice(text.lastIndexOf("\n", el.selectionStart - 1) + 1))) {
            e.preventDefault();
            const ls = text.lastIndexOf("\n", el.selectionStart - 1) + 1;
            const pos = el.selectionStart;
            if (e.shiftKey) { if (text.startsWith("  ", ls)) { pending.current = { start: pos - 2, end: pos - 2 }; setText(text.slice(0, ls) + text.slice(ls + 2)); } }
            else { pending.current = { start: pos + 2, end: pos + 2 }; setText(text.slice(0, ls) + "  " + text.slice(ls)); }
          }
          if (e.key === "Escape") { e.stopPropagation(); save(); setEditing(false); }
        }}
        className="block w-full resize-none bg-transparent p-3 text-[15px] leading-relaxed outline-none placeholder:text-faint" />
      {note && <p className="px-3 pb-1 text-[11px] text-danger">{note}</p>}
      <p className="px-3 pb-2 text-[11px] text-faint">Lists keep going when you press Enter · Tab indents · Ctrl+B bold, Ctrl+I italic, Ctrl+U underline, Ctrl+K link · colour, size and alignment are on the toolbar · drop or paste a picture straight in</p>
    </div>
  );
}
