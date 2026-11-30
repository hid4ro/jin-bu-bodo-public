const PREFIX = "jin-bu-bodo:waiting-redo-draft:";

export type RedoDraft = {
  comment: string;
  revision: string;
};

// Keep edits and discards for the lifetime of the current page when the
// browser cannot persist them.
const memoryDrafts = new Map<string, RedoDraft>();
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

export function readRedoDraft(itemId: number, requestId: string): {
  draft: RedoDraft | null;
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

export function saveRedoDraft(itemId: number, requestId: string, draft: RedoDraft): boolean {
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
export function clearRedoDraft(itemId: number, requestId: string, revision: string): boolean {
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

// guide29 drafts have no request ID. Make them and older request drafts
// available to copy, without placing their text in a new request's textarea.
export function readOtherRedoDrafts(itemId: number, requestId: string) {
  const legacy = PREFIX + itemId;
  const current = requestKey(itemId, requestId);
  const keys = new Set(memoryDrafts.keys());
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key === legacy || key?.startsWith(legacy + ":")) keys.add(key);
    }
  } catch {
    // Memory drafts from the current page can still be copied.
  }
  return [...keys].flatMap((key) => {
    if (key === current || (key !== legacy && !key.startsWith(legacy + ":"))) return [];
    try {
      const draft = memoryDrafts.get(key) ?? readStoredDraft(key);
      return draft ? [{ key, comment: draft.comment, legacy: key === legacy }] : [];
    } catch {
      return [];
    }
  });
}
