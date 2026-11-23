import { inlineRuns, type Align, type Run, type Size } from "../components/notes";
import { utf8, zip, type ZipEntry } from "./zip";

// A note as a Word document. A .docx is a ZIP of XML, so Cadence writes the XML and zips it:
// no server, no library, and what Word opens is a real .docx rather than an HTML file wearing
// its name.

export interface DocxImage { id: string; bytes: Uint8Array; mime: string; width: number; height: number }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Word measures in half-points; the body text is 11pt. */
const SIZE_HALF: Record<Size | "body" | "h1" | "h2" | "h3", number> = { small: 18, body: 22, large: 28, huge: 36, h1: 40, h2: 32, h3: 26 };

/** The same colours the app uses, as the fixed hex Word needs. */
const INK_HEX: Record<string, string> = {
  red: "C0392B", orange: "C2660F", amber: "9A7312", green: "3F7F55",
  teal: "11776B", blue: "2A5FC4", purple: "6D44B8", pink: "B03A6E", grey: "6F6C7A",
};

const EMU_PER_PX = 9525;
const MAX_WIDTH_EMU = 5943600; // 6.5 inches: a letter page less one-inch margins
const TEXT_WIDTH_TWIPS = 9360;  // the same 6.5 inches, in the twentieths of a point tables use

function runXml(r: Run, base: number, rels: Map<string, string>): string {
  const props: string[] = [];
  if (r.bold) props.push("<w:b/>");
  if (r.italic) props.push("<w:i/>");
  if (r.underline || r.href) props.push('<w:u w:val="single"/>');
  if (r.strike) props.push("<w:strike/>");
  if (r.mark) props.push('<w:highlight w:val="yellow"/>');
  if (r.code) props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>');
  const colour = r.href ? "2A5FC4" : r.ink ? INK_HEX[r.ink] : null;
  if (colour) props.push(`<w:color w:val="${colour}"/>`);
  const half = r.size ? SIZE_HALF[r.size] : base;
  if (half !== 22) props.push(`<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`);
  const rPr = props.length ? `<w:rPr>${props.join("")}</w:rPr>` : "";
  const text = `<w:r>${rPr}<w:t xml:space="preserve">${esc(r.text)}</w:t></w:r>`;
  if (!r.href) return text;
  const id = rels.get(r.href) ?? (() => { const n = `rHy${rels.size + 1}`; rels.set(r.href!, n); return n; })();
  return `<w:hyperlink r:id="${id}">${text}</w:hyperlink>`;
}

function para(runs: Run[], o: { align?: Align; indent?: number; size?: number; bold?: boolean; space?: boolean; shade?: boolean } = {}, rels = new Map<string, string>()): string {
  const pPr: string[] = [];
  if (o.align && o.align !== "left") pPr.push(`<w:jc w:val="${o.align === "justify" ? "both" : o.align}"/>`);
  if (o.indent) pPr.push(`<w:ind w:left="${o.indent}"/>`);
  if (o.space) pPr.push('<w:spacing w:before="200" w:after="80"/>');
  if (o.shade) pPr.push('<w:shd w:val="clear" w:fill="F2F0EA"/>');
  const body = runs.map(r => runXml({ ...r, bold: o.bold || r.bold }, o.size ?? 22, rels)).join("");
  return `<w:p>${pPr.length ? `<w:pPr>${pPr.join("")}</w:pPr>` : ""}${body}</w:p>`;
}

function imageXml(img: DocxImage, n: number): string {
  const scale = Math.min(1, MAX_WIDTH_EMU / (img.width * EMU_PER_PX));
  const cx = Math.round(img.width * EMU_PER_PX * scale);
  const cy = Math.round(img.height * EMU_PER_PX * scale);
  return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n + 1}" name="Picture ${n + 1}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${n + 1}" name="Picture ${n + 1}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(\[( |x|X)\]\s+)?(.*)$/;

/** Turns the note's Markdown into the body of a Word document. */
export function bodyXml(markdown: string, images: DocxImage[], rels: Map<string, string>): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let align: Align = "left";
  let i = 0;
  const seen = new Map(images.map((im, n) => [im.id, n]));

  while (i < lines.length) {
    const line = lines[i];

    const fence = line.match(/^:::\s*(left|center|right|justify)\s*$/i);
    if (fence) { align = fence[1].toLowerCase() as Align; i++; continue; }
    if (/^:::\s*$/.test(line)) { align = "left"; i++; continue; }

    if (!line.trim()) { i++; continue; }

    const img = line.match(/^!\[([^\]]*)\]\(file:([a-z0-9]+)\)\s*$/i);
    if (img) {
      const n = seen.get(img[2]);
      if (n != null) out.push(imageXml(images[n], n));
      else out.push(para(inlineRuns(img[1] || "Picture"), { align }, rels));
      i++; continue;
    }

    if (/^```/.test(line)) {
      i++;
      const body: string[] = [];
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      for (const b of body) out.push(para([{ text: b, code: true }], { align, shade: true }, rels));
      continue;
    }

    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const size = h[1].length === 1 ? SIZE_HALF.h1 : h[1].length === 2 ? SIZE_HALF.h2 : SIZE_HALF.h3;
      out.push(para(inlineRuns(h[2]), { align, size, bold: true, space: true }, rels));
      i++; continue;
    }

    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { out.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CCCCCC"/></w:pBdr></w:pPr></w:p>'); i++; continue; }

    if (/^>\s?/.test(line)) {
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        out.push(para(inlineRuns(lines[i].replace(/^>\s?/, "")), { align, indent: 360 }, rels));
        i++;
      }
      continue;
    }

    // A table: a header row, a row of dashes, then the body.
    if (/\|/.test(line) && i + 1 < lines.length && /\|/.test(lines[i + 1]) && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1])) {
      const cells = (l: string) => l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map(c => c.trim());
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) rows.push(cells(lines[i++]));
      const row = (cs: string[], bold: boolean, w: number) =>
        `<w:tr>${head.map((_, k) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${para(inlineRuns(cs[k] ?? ""), { bold }, rels)}</w:tc>`).join("")}</w:tr>`;
      // w:tblGrid is not optional: without it a reader cannot tell how many columns there are,
      // and quietly drops all but the first — which is what LibreOffice and pandoc both did.
      const colWidth = Math.floor(TEXT_WIDTH_TWIPS / Math.max(1, head.length));
      out.push(
        `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${TEXT_WIDTH_TWIPS}" w:type="dxa"/>` +
        `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(e => `<w:${e} w:val="single" w:sz="4" w:color="BFBFBF"/>`).join("")}</w:tblBorders></w:tblPr>` +
        `<w:tblGrid>${head.map(() => `<w:gridCol w:w="${colWidth}"/>`).join("")}</w:tblGrid>` +
        row(head, true, colWidth) + rows.map(r => row(r, false, colWidth)).join("") + "</w:tbl><w:p/>",
      );
      continue;
    }

    if (LIST_RE.test(line)) {
      let n = 0;
      while (i < lines.length && LIST_RE.test(lines[i])) {
        const m = lines[i].match(LIST_RE)!;
        const depth = Math.floor(m[1].replace(/\t/g, "  ").length / 2);
        const ordered = /\d/.test(m[2]);
        if (ordered && depth === 0) n++;
        const bullet = m[3] ? (m[4].toLowerCase() === "x" ? "☒ " : "☐ ") : ordered ? `${depth === 0 ? n : 1}. ` : "• ";
        out.push(para([{ text: bullet }, ...inlineRuns(m[5])], { align, indent: 360 + depth * 360 }, rels));
        i++;
      }
      continue;
    }

    const block: string[] = [];
    while (i < lines.length && lines[i].trim() && !LIST_RE.test(lines[i])
      && !/^(#{1,3}\s|>|```|:::|-{3,}\s*$)/.test(lines[i])
      && !/^!\[[^\]]*\]\(file:[a-z0-9]+\)\s*$/i.test(lines[i])) block.push(lines[i++]);
    if (block.length) out.push(para(inlineRuns(block.join(" ")), { align }, rels));
  }

  return out.join("") || "<w:p/>";
}

const extOf = (mime: string) => (mime === "image/png" ? "png" : mime === "image/gif" ? "gif" : "jpeg");

/** The whole document, ready to save. */
export function buildDocx(title: string, markdown: string, images: DocxImage[]): Blob {
  const rels = new Map<string, string>();
  const body = bodyXml(markdown, images, rels);
  const heading = title.trim() ? para(inlineRuns(title), { size: SIZE_HALF.h1, bold: true, space: true }, rels) : "";

  const relXml = [
    ...images.map((im, n) => `<Relationship Id="rImg${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${n}.${extOf(im.mime)}"/>`),
    ...[...rels].map(([href, id]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(href)}" TargetMode="External"/>`),
  ].join("");

  const exts = [...new Set(images.map(im => extOf(im.mime)))];

  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      exts.map(e => `<Default Extension="${e}" ContentType="image/${e === "jpeg" ? "jpeg" : e}"/>`).join("") +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`) },
    { name: "_rels/.rels", data: utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`) },
    { name: "word/_rels/document.xml.rels", data: utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relXml}</Relationships>`) },
    { name: "word/document.xml", data: utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
      `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
      `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
      `<w:body>${heading}${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>` +
      `<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`) },
    ...images.map((im, n) => ({ name: `word/media/image${n}.${extOf(im.mime)}`, data: im.bytes })),
  ];

  return new Blob([zip(entries)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}
