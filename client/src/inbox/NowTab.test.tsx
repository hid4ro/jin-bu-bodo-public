import { setupHappyDomGlobals, teardownHappyDomGlobals } from "../testHappyDomSetup";
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { NowRequest } from "./NowTab";

setupHappyDomGlobals();
const { act, createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { NowTab } = await import("./NowTab");
const { CasePage } = await import("./CasePage");

beforeAll(() => setupHappyDomGlobals());
afterAll(() => teardownHappyDomGlobals());

test("その場の回答でカードが抜け、次の依頼をステッパーと案件ページから開ける", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const now = window.matchMedia;
  window.matchMedia = (query) => {
    const media = now.call(window, query);
    Object.defineProperty(media, "matches", { value: query.includes("reduced-motion") });
    return media;
  };
  const requests: NowRequest[] = Array.from({ length: 3 }, (_, index) => ({
    key: String(index), itemId: index + 1, title: `依頼${index + 1}`, person: "担当",
    ago: "5分前", createdAt: 0, body: "v2.8.14 を確認", version: "2.8.14", structured: false,
    files: [{ id: index, name: "app-v2813.apk", url: "/example.apk" }],
  }));
  const replies: number[] = [];
  const opened: [number, boolean | undefined][] = [];
  const noop = () => {};
  function Harness() {
    const [waiting, setWaiting] = useState(requests);
    const [sheet, openSheet] = useState<"waiting" | "working">();
    return createElement(NowTab, {
      requests: waiting, portrait: () => undefined, oldest: "5分前", columns: [],
      work: [], queue: [], pool: [], held: [], unread: 0, hours: new Set<number>(), hands: 0,
      timeline: { today: "2026-12-10", nowHour: 16, rows: [
        { id: 4, title: "予定の案件", at: "2026-12-10T16:00", detail: "開始予定", kind: "current" },
      ] },
      sheet, disabled: false, queueBusy: false, poolError: false, undo: [],
      onRetryPool: noop, openItem: (id, replace) => opened.push([id, replace]),
      openSheet, close: () => openSheet(undefined), openReports: noop, openToday: noop,
      onDisplayed: noop, onReply: (request) => {
        replies.push(request.itemId);
        setWaiting((current) => current.filter((item) => item.key !== request.key));
      },
      onRank: async () => "", onProposal: async () => "", onPoke: async () => true,
      onRemove: noop, onExclude: noop, openWaitingList: noop, onUndo: noop,
    });
  }
  const click = async (label: string, scope: ParentNode = host) => {
    const button = Array.from(scope.querySelectorAll("button")).find((item) => item.textContent === label);
    expect(button).toBeDefined();
    await act(async () => button?.click());
  };

  try {
    await act(async () => root.render(createElement(Harness)));
    expect(host.querySelector(".ask")?.textContent).toContain("本文と版が違います");
    const timeline = host.querySelector(".now-grid .panel + ul.tl");
    expect(timeline?.querySelector("time")?.textContent).toBe("16:00");
    expect(timeline?.querySelector("li.now em")?.textContent).toBe("いま");
    await act(async () => timeline?.querySelector("button")?.click());
    expect(opened).toEqual([[4, undefined]]);
    opened.length = 0;
    await click("試した・OK");
    expect(replies).toEqual([1]);
    expect(host.querySelector(".ask")?.textContent).toContain("依頼2");
    expect(host.querySelector(".toast.on")?.textContent).toContain("OK");
    await click("続けて片付ける");
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("依頼2");
    await click("あとで", dialog);
    expect(dialog.textContent).toContain("依頼3");
    await click("大きく開く", dialog);
    expect(opened).toEqual([[3, true]]);
  } finally {
    await act(async () => root.unmount());
    window.matchMedia = now;
    host.remove();
  }
});

test("今の次は動きの下に1行だけ出て、記録には過去の次だけが並ぶ", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(CasePage, {
      title: "資料の確認", backLabel: "今日", close: () => {}, next: "表を確認する",
      renderTab: (tab) => tab === "log" ? createElement("details", null,
        createElement("summary", null, "これまでの次"), "済んだ手順") : "作業中",
    })));
    const tabs = host.querySelectorAll<HTMLButtonElement>(".ptabs button");
    const record = Array.from(tabs).find((button) => button.textContent === "記録");
    expect(host.querySelector("details")).toBeNull();
    expect(host.querySelectorAll(".nextline")).toHaveLength(1);
    expect(host.querySelector(".nextline p")?.textContent).toBe("表を確認する");
    await act(async () => record?.click());
    expect(record?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector("details summary")?.textContent).toBe("これまでの次");
    expect(host.querySelector(".nextline")).toBeNull();
    expect(host.textContent).not.toContain("表を確認する");
    await act(async () => tabs[0]?.click());
    expect(host.textContent?.match(/表を確認する/g)).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("今タブのqueue行にも罪悪感メーター（日数・sr-only）が出る", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const noop = () => {};
  try {
    await act(async () => root.render(createElement(NowTab, {
      requests: [], portrait: () => undefined, oldest: "たった今", columns: [], work: [],
      queue: [{ id: 1, rank: 1, title: "確認の案件", person: "担当", status: "あなたの返事待ち",
        waiting: true, locked: false, removable: true,
        waitingSince: new Date(Date.now() - 4.2 * 24 * 60 * 60 * 1000).toISOString() }],
      pool: [], held: [], unread: 0, hours: new Set<number>(), hands: 0,
      timeline: { today: "2026-12-19", nowHour: 20, rows: [] },
      disabled: false, queueBusy: false, poolError: false, undo: [],
      onRetryPool: noop, openItem: noop, openSheet: noop, close: noop,
      openWaitingList: noop, onDisplayed: noop, onReply: noop, onUndo: noop,
      onRank: async () => "", onProposal: async () => "", onPoke: async () => true,
      onRemove: noop, onExclude: noop, openReports: noop, openToday: noop,
    })));
    const em = host.querySelector(".queue em.w");
    expect(em?.getAttribute("data-waiting-guilt-level")).toBe("3");
    expect(em?.textContent).toContain("🥺 4日");
    expect(em?.querySelector(".sr-only")?.textContent).toBe("4日経過");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
