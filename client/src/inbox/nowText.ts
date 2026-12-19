export function oneLine(text: string, limit = 32): string {
  const chars = Array.from(text.trim().replace(/\s+/g, " "));
  return chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : chars.join("");
}

export function previewLines(text: string): string {
  return text.trim().split(/\r?\n/).filter((line) => line.trim()).slice(0, 2)
    .map((line) => oneLine(line, 52)).join(" ");
}

export function attachmentVersionMismatch(version: string | null, body: string, filename: string): boolean {
  const stated = /\bv?(\d+(?:\.\d+)+)\b/i;
  const target = body.match(/\bv(\d+(?:\.\d+)+)\b/i)?.[1] ?? version?.match(stated)?.[1];
  if (!target) return false;
  const stem = filename.replace(/\.[a-z][\da-z]*$/i, "");
  const fileVersion = stem.match(/(?:^|[^a-z\d])v?(\d+(?:\.\d+)+)(?=$|[^a-z\d])/i)?.[1];
  if (fileVersion) return fileVersion !== target;
  const compactFile = stem.match(/(?:^|[^a-z\d])v(\d+)(?=$|[^a-z\d])/i)?.[1];
  return compactFile != null && compactFile !== target.replaceAll(".", "");
}

/** 添付の出し方：本文の版と合うもの（版の書いていない物も含む）を新しい順に limit 個まで見せ、残りは畳む。
    合うものが一つも無い時は、いちばん新しい1件だけ見せる（版違いの印はその1件にだけ付く）。 */
export function pickAttachments<T extends { id: number; name: string }>(files: readonly T[], version: string | null, body: string, limit = 2): { shown: T[]; rest: T[] } {
  const newest = [...files].sort((a, b) => b.id - a.id);
  const fits = newest.filter((file) => !attachmentVersionMismatch(version, body, file.name)).slice(0, limit);
  const shown = fits.length ? fits : newest.slice(0, 1);
  return { shown, rest: newest.filter((file) => !shown.includes(file)) };
}
