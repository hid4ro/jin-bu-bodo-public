// 「済」コメントの下書き保存（item 139 subtask 1818、
// 2026-11-29）。やり直し側の下書き（waitingRedoDraft）と対の
// 仕組みで、構造も同じにしてある。
//
// 経緯（sub 1816 の調査）：済コメントは入力がコンポーネントの
// state だけにあり、パネルを閉じる／アプリを切り替える／再描
// 画で再マウントされると、その時点でコメントが消えていた（本
// 人がコメントを書いたのに「押していない」ように見える一因）。
// 入力のたびに端末へ保存し、パネルを開くときに復元する。確定
// 送信が保存できた時点でだけ下書きを消す（キャンセルや Esc で
// 閉じても下書きは残る＝書きかけが消えないことが目的）。
const PREFIX = "jin-bu-bodo:waiting-done-draft:";

export type DoneDraft = {
  comment: string;
  revision: string;
};

// Keep edits and discards for the lifetime of the current page when the
// browser cannot persist them.
const memoryDrafts = new Map<string, DoneDraft>();
const discardedRevisions = new Map<string, string>();

function requestKey(itemId: number, requestId: string): string {
  return `${PREFIX}${itemId}:${encodeURIComponent(requestId)}`;
}

function readStoredDraft(key: string): { comment: string; revision?: string } | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" ||
    !("comment" in value) || typeof value.comment !== "string" || !value.comment
  ) return null;
  const revision = "revision" in value && typeof value.revision === "string"
    ? value.revision
    : undefined;
  return revision && revision === discardedRevisions.get(key)
    ? null
    : { comment: value.comment, revision };
}

export function readDoneDraft(itemId: number, requestId: string): {
  draft: DoneDraft | null;
  persisted: boolean;
} {
  const key = requestKey(itemId, requestId);
  const memory = memoryDrafts.get(key);
  if (memory) return { draft: memory, persisted: false };
  try {
    const stored = readStoredDraft(key);
    return {
      draft: stored?.revision ? { comment: stored.comment, revision: stored.revision } : null,
      persisted: true,
    };
  } catch {
    return { draft: null, persisted: false };
  }
}

export function saveDoneDraft(itemId: number, requestId: string, draft: DoneDraft): boolean {
  const key = requestKey(itemId, requestId);
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    memoryDrafts.delete(key);
    discardedRevisions.delete(key);
    return true;
  } catch {
    memoryDrafts.set(key, draft);
    return false;
  }
}

// Sending or discarding an older edit must leave a newer edit intact.
export function clearDoneDraft(itemId: number, requestId: string, revision: string): boolean {
  const key = requestKey(itemId, requestId);
  if (memoryDrafts.get(key)?.revision === revision) memoryDrafts.delete(key);
  try {
    if (readStoredDraft(key)?.revision === revision) localStorage.removeItem(key);
    return true;
  } catch {
    discardedRevisions.set(key, revision);
    return false;
  }
}
