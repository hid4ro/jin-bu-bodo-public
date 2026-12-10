import { useCallback, useEffect, useRef, useState } from "react";

export const boardTabs = [
  ["now", "いま"],
  ["today", "今日"],
  ["past/cases", "これまで"],
] as const;

export const pastTabs = [
  ["past/cases", "案件"],
  ["past/reports", "報告"],
  ["past/look", "検証"],
  ["past/files", "ファイル"],
] as const;

export type BoardView = "now" | "today" | typeof pastTabs[number][0];
type BoardSheet = "waiting" | "case-waiting" | "answer" | "waiting-list" | "working" | "reports" | "edit";
type BoardRoute = {
  view: BoardView;
  itemId?: number;
  lessonId?: number;
  caseTab?: "act" | "talk" | "files" | "log";
  sheet?: BoardSheet;
  canGoBack?: boolean;
};

function isView(value: unknown): value is BoardView {
  return boardTabs.some(([view]) => view === value) ||
    pastTabs.some(([view]) => view === value);
}

export function readBoardRoute(hash: string, state?: unknown): BoardRoute {
  const route = hash.slice(1);
  const saved = (state as { board?: BoardRoute } | null | undefined)?.board;
  const item = /^item-([1-9]\d*)$/.exec(route);
  if (item && Number.isSafeInteger(Number(item[1]))) {
    const itemId = Number(item[1]);
    if (saved?.itemId === itemId && isView(saved.view)) return saved;
    return { view: "now", itemId };
  }
  const view = isView(route) ? route : route === "past" ? "past/cases" : "now";
  return saved?.view === view && saved.itemId == null ? saved : { view };
}

export function boardHash({ view, itemId }: BoardRoute): string {
  return itemId == null ? `#${view}` : `#item-${itemId}`;
}

function currentRoute(): BoardRoute {
  return readBoardRoute(window.location.hash, window.history.state);
}

function writeRoute(route: BoardRoute, replace = false) {
  const method = replace ? "replaceState" : "pushState";
  window.history[method]({ ...window.history.state, board: route }, "", boardHash(route));
}

export function useBoardNavigation() {
  const [route, setRoute] = useState(currentRoute);
  const closing = useRef(false);
  useEffect(() => {
    const sync = () => {
      closing.current = false;
      setRoute(currentRoute());
    };
    const initial = currentRoute();
    if (initial.itemId != null && !initial.canGoBack) {
      // Give a direct case link an in-board destination when dismissed.
      writeRoute({ view: initial.view }, true);
      writeRoute({ ...initial, canGoBack: true });
      sync();
    }
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);

  const navigate = useCallback((next: BoardRoute, replace = false) => {
    writeRoute(next, replace);
    setRoute(next);
  }, []);

  const openItem = useCallback((itemId: number, replace = false, caseTab?: BoardRoute["caseTab"], sheet?: "case-waiting" | "answer") => {
    const current = currentRoute();
    navigate({ view: current.view, itemId, caseTab, sheet, canGoBack: !replace || current.canGoBack }, replace);
  }, [navigate]);

  const openSheet = useCallback((sheet: BoardSheet) => {
    navigate({ ...currentRoute(), sheet, canGoBack: true });
  }, [navigate]);

  const close = useCallback(() => {
    const current = currentRoute();
    if (closing.current || current.view !== route.view ||
        current.itemId !== route.itemId || current.sheet !== route.sheet) return;
    if (route.canGoBack) {
      closing.current = true;
      window.history.back();
    } else {
      navigate({ view: route.view }, true);
    }
  }, [navigate, route]);

  return { route, navigate, openItem, openSheet, close };
}
