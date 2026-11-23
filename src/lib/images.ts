import { idb } from "./idb";
import { uid } from "./model";
import { put } from "./store";

// Pictures, kept the way task attachments already are: the bytes live on the device and go to your
// Drive on the next sync, and a record in `files` says what they are. A note refers to one by id,
// so the same picture can sit in a note and a task without being stored twice.

/** Big phone photos are scaled down (longest side 2400px) so they sync quickly; other files are kept as they are. */
export async function shrinkPhoto(f: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(f.type) || f.size < 1.5 * 1024 * 1024) return f;
  try {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>(r => c.toBlob(r, "image/jpeg", 0.85));
    if (!blob || blob.size >= f.size) return f;
    return new File([blob], f.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch { return f; }
}

export const MAX_FILE = 25 * 1024 * 1024;

export class TooBig extends Error {
  constructor(public name: string) { super(`${name} is over 25 MB`); }
}

/** Stores one picture and returns its id, ready to put in a note as ![name](file:id). */
export async function storeImage(original: File): Promise<{ id: string; name: string }> {
  const f = await shrinkPhoto(original);
  if (f.size > MAX_FILE) throw new TooBig(f.name);
  const id = uid();
  await idb.setBlob(`file:${id}`, new Blob([f], { type: f.type }));
  put("files", id, { name: f.name, mime: f.type, size: f.size, driveId: null });
  return { id, name: f.name.replace(/\.\w+$/, "") };
}

/** The image files out of a drop or a paste, if there are any. */
export const imagesIn = (list: FileList | null | undefined): File[] =>
  list ? Array.from(list).filter(f => f.type.startsWith("image/")) : [];
