import { useCallback, useLayoutEffect, useRef, useState } from "react";

const WAITING_LAST_SEEN_KEY = "jin-bu-bodo:waiting-last-seen";

type WaitingReadItem = {
  id: number;
  content_updated_at: string | null;
  updated_at: string;
};

type WaitingReadState = {
  version: 1;
  // 初回、または旧版が保存した既読時刻。以後は案件ごとに既読を記録する。
  baselineMs: number;
  seen: Record<string, number>;
};

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function waitingUpdatedAt(item: WaitingReadItem): number {
  return Date.parse(item.content_updated_at ?? item.updated_at);
}

function readWaitingState(): WaitingReadState | null {
  try {
    const raw = window.localStorage.getItem(WAITING_LAST_SEEN_KEY);
    if (raw == null) return null;
    const value: unknown = JSON.parse(raw);
    const now = Date.now();
    if (isTimestamp(value) && value <= now) {
      return { version: 1, baselineMs: value, seen: {} };
    }
    if (
      value == null || typeof value !== "object" ||
      !("version" in value) || value.version !== 1 ||
      !("baselineMs" in value) || !isTimestamp(value.baselineMs) ||
      !("seen" in value) || value.seen == null ||
      typeof value.seen !== "object" || Array.isArray(value.seen)
    ) {
      return null;
    }
    const seen: Record<string, number> = {};
    for (const [id, time] of Object.entries(value.seen)) {
      if (/^[1-9]\d*$/.test(id) && isTimestamp(time)) seen[id] = time;
    }
    return { version: 1, baselineMs: Math.min(value.baselineMs, now), seen };
  } catch {
    return null;
  }
}

function persistWaitingState(state: WaitingReadState): void {
  try {
    window.localStorage.setItem(WAITING_LAST_SEEN_KEY, JSON.stringify(state));
  } catch {
    // 保存できない環境でも、現在のページでは既読を保持する。
  }
}

function mergeWaitingState(
  current: WaitingReadState,
  stored: WaitingReadState | null,
  displayed: ReadonlyMap<number, number>,
): WaitingReadState {
  const baselineMs = Math.max(current.baselineMs, stored?.baselineMs ?? 0);
  const seen = { ...current.seen };
  for (const [key, time] of Object.entries(stored?.seen ?? {})) {
    seen[key] = Math.max(seen[key] ?? baselineMs, time);
  }
  for (const [id, time] of displayed) {
    seen[id] = Math.max(seen[id] ?? baselineMs, time);
  }
  for (const key of Object.keys(seen)) {
    if (seen[key]! <= baselineMs) delete seen[key];
  }
  return { version: 1, baselineMs, seen };
}

function initialWaitingState(): WaitingReadState {
  return readWaitingState() ?? { version: 1, baselineMs: Date.now(), seen: {} };
}

export function useWaitingUnread(active: boolean, enabled: boolean) {
  const [read, setRead] = useState(() => enabled ? initialWaitingState() : null);
  const persisted = useRef(read);
  const wasActive = useRef(active);
  const displayed = useRef<readonly WaitingReadItem[]>([]);
  const seenThisVisit = useRef(new Map<number, number>());

  useLayoutEffect(() => {
    if (!enabled) return;
    const stored = readWaitingState();
    const next = persisted.current ?? stored ?? initialWaitingState();
    if (persisted.current == null) {
      persisted.current = next;
      setRead(next);
    }
    if (!stored) persistWaitingState(next);
  }, [enabled]);

  // タブ切替やページ破棄の時刻ではなく、表示済みの版を集める。
  const rememberVisible = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    const seen = seenThisVisit.current;
    for (const item of displayed.current) {
      const time = waitingUpdatedAt(item);
      if (!isTimestamp(time)) continue;
      if (time > (seen.get(item.id) ?? 0)) seen.set(item.id, time);
    }
  }, []);

  const recordDisplayed = useCallback((items: readonly WaitingReadItem[]) => {
    displayed.current = items;
    rememberVisible();
  }, [rememberVisible]);

  const flushVisit = useCallback((updateDisplay: boolean) => {
    const previous = persisted.current;
    if (!previous || seenThisVisit.current.size === 0) return;
    const stored = readWaitingState();
    const next = mergeWaitingState(previous, stored, seenThisVisit.current);
    persisted.current = next;
    if (!stored || JSON.stringify(stored) !== JSON.stringify(next)) {
      persistWaitingState(next);
    }
    // 非表示・pagehide では保存だけ行い、同じ訪問のポチを残す。
    if (updateDisplay) setRead(next);
  }, []);

  useLayoutEffect(() => {
    if (wasActive.current && !active) {
      flushVisit(true);
      seenThisVisit.current.clear();
      displayed.current = [];
    }
    wasActive.current = active;
  }, [active, flushVisit]);

  useLayoutEffect(() => {
    if (!active) return;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushVisit(false);
      else rememberVisible();
    };
    const onPageHide = () => flushVisit(false);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", rememberVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", rememberVisible);
    };
  }, [active, flushVisit, rememberVisible]);

  const isUnread = useCallback((item: WaitingReadItem) =>
    enabled && read != null &&
    waitingUpdatedAt(item) > Math.max(read.baselineMs, read.seen[item.id] ?? 0),
  [enabled, read]);

  return { isUnread, recordDisplayed };
}
