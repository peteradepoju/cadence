import { buildDocx, type DocxImage } from "./docx";
import { fileBlob } from "./sync";
import { all } from "./store";
import { today } from "./dates";

// Saving a note somewhere else: as a Word document, or printed (which is how you get a PDF).

export const fileName = (title: string) =>
  `${title.replace(/[^\w\s-]/g, "").trim().slice(0, 60) || "note"}-${today()}`;

export function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Every picture the note refers to, with the size Word needs to lay it out. */
export async function imagesFor(markdown: string): Promise<DocxImage[]> {
  const ids = [...new Set([...markdown.matchAll(/!\[[^\]]*\]\(file:([a-z0-9]+)\)/gi)].map(m => m[1]))];
  const out: DocxImage[] = [];
  for (const id of ids) {
    try {
      const blob = await fileBlob(id);
      if (!blob) continue;
      const meta = all("files").find(f => f.id === id);
      const mime = blob.type && blob.type !== "application/octet-stream" ? blob.type : meta?.mime || "image/jpeg";
      // Word reads PNG, JPEG and GIF; anything else is redrawn as a PNG so it still arrives.
      const usable = /^image\/(png|jpeg|gif)$/.test(mime) ? { blob, mime } : await toPng(blob, mime);
      const { width, height } = await sizeOf(usable.blob);
      out.push({ id, bytes: new Uint8Array(await usable.blob.arrayBuffer()), mime: usable.mime, width, height });
    } catch { /* a picture that can't be read is simply left out */ }
  }
  return out;
}

async function sizeOf(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    const bmp = await createImageBitmap(blob);
    return { width: bmp.width, height: bmp.height };
  } catch { return { width: 600, height: 400 }; }
}

async function toPng(blob: Blob, mime: string): Promise<{ blob: Blob; mime: string }> {
  try {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    c.getContext("2d")!.drawImage(bmp, 0, 0);
    const png = await new Promise<Blob | null>(r => c.toBlob(r, "image/png"));
    if (png) return { blob: png, mime: "image/png" };
  } catch { /* fall through */ }
  return { blob, mime };
}

export async function downloadWord(title: string, markdown: string) {
  const images = await imagesFor(markdown);
  save(buildDocx(title, markdown, images), `${fileName(title)}.docx`);
}
