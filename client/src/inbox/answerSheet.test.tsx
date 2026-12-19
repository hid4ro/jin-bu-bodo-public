import { setupHappyDomGlobals, teardownHappyDomGlobals } from "../testHappyDomSetup";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { NowRequest } from "./NowTab";

setupHappyDomGlobals();
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { NowTab } = await import("./NowTab");

beforeAll(() => setupHappyDomGlobals());
afterAll(() => teardownHappyDomGlobals());

test("「質問に答える」は案件ページを出さず、答えるシートだけを開く", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const request: NowRequest = {
    key: "q", itemId: 7, title: "写真を選ぶ", person: "担当", ago: "5分前", createdAt: 0,
    body: "どちらがよいか選んでください", version: null, structured: true, files: [],
  };
  const opened: unknown[][] = [];
  const noop = () => {};
  try {
    await act(async () => root.render(createElement(NowTab, {
      requests: [request], portrait: () => undefined, oldest: "5分前", columns: [],
      work: [], queue: [], pool: [], held: [], unread: 0, hours: new Set<number>(), hands: 0,
      sheet: undefined, disabled: false, queueBusy: false, poolError: false, undo: [],
      onRetryPool: noop, openItem: (...args: unknown[]) => opened.push(args),
      openSheet: noop, close: noop, openReports: noop, openToday: noop, onDisplayed: noop, onReply: noop,
      onRank: async () => "", onProposal: async () => "", onPoke: async () => true,
      onRemove: noop, onExclude: noop, openWaitingList: noop, onUndo: noop,
    })));
    const answer = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "質問に答える");
    await act(async () => answer?.click());
    expect(opened).toEqual([[7, false, "talk", "answer"]]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("答え終わって依頼が消えたら、送った印を見せてから、答えるシートは閉じて来た所へ戻る", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  expect(app).toMatch(/if \(displayed\.waiting_request\) answering\.current = true;\s*else if \(answering\.current\) \{ answering\.current = false; setSent\(true\); \}/);
  expect(app).toContain("const timer = window.setTimeout(() => setLeaving(true), calm() ? 0 : 1100);");
  expect(app).toContain('<NowSheet label="確認依頼" close={close} leaving={leaving}');
  expect(app).toContain('requestOpen={sheet === "case-waiting" || sheet === "answer"} bare={sheet === "answer"}');
  const nav = readFileSync(new URL("./boardNavigation.ts", import.meta.url), "utf8");
  expect(nav).toContain('navigate({ view: current.view, itemId, caseTab, sheet, canGoBack: !replace || current.canGoBack }, replace)');
});

test("シートの中の質問フォームは B+ の色と形に付け替える", () => {
  const css = readFileSync(new URL("./bplus.css", import.meta.url), "utf8");
  expect(css).toContain(".bp .req{--text:var(--ink);--border:var(--rule)");
  expect(css).toContain(".bp .req [role=radio][aria-checked=true]{background:var(--ink)!important;color:var(--bg)!important}");
  expect(css).toContain(".bp .req .vis-done-btn{background:var(--red)");
});
