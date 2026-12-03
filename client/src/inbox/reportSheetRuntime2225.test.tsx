// subtask 2225（あいすたんレビュー指摘 d1・d2・b の実行時テスト）。
// renderToStaticMarkup では effect（開いた瞬間の既読化）もクリックも
// 走らないため、happy-dom＋act で描画する（liveTileText2114 と同じ土台）。
// 対象：
// - d1：要約帯の数字タップ／第4章「全文一覧」が本当に onOpenReports を
//   呼ぶか（InboxHome の実行時描画）。App の openReportsSheet が渡す
//   initialExpandedIds で開いたときに未読すべてが実際に展開されるか
//   （ReportListSheet の実行時描画。App 側の式と同じ値を渡す。
//   subtask 2246、item 293 のやり直しで最新未読1件から全未読へ広げた）。
// - d2：数字タップ経路相当の初期状態から閉じたときに現行ルール通り
//   既読化されるか（未読なし時は何も起きないか）。
// - b：再オープン時に initialExpandedId が再適用されるか（開くたびに
//   新規マウントになることの実行時確認）。
// なお App 全体の実行時描画はこのハーネスでは行わない（App は Space
// SDK 経由のサーバークエリを要し、描画する前例が無い。App→シートの
// prop 渡しは stage7c2.test.tsx のソース検査で固定する）。
import {
  setupHappyDomGlobals,
  teardownHappyDomGlobals,
} from "../testHappyDomSetup";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import type { ReactElement } from "react";
import type { Root } from "react-dom/client";
import type { ReportSheetItem } from "./reportSheet";

setupHappyDomGlobals();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { InboxHome } = await import("./Home");
const { ReportListSheet, unreadReportIds } =
  await import("./reportSheet");

// グローバルの用意と後始末は testHappyDomSetup に任せる。
afterAll(() => teardownHappyDomGlobals());

// afterAll で外されたグローバルを beforeAll で登録し直す（理由は
// testHappyDomSetup のコメント参照）。
beforeAll(() => {
  setupHappyDomGlobals();
});

const NOW = new Date(2026, 10, 30, 6, 30); // 2026-11-30 06:30（ローカル）

function item(partial: Partial<ReportSheetItem> & { id: number }): ReportSheetItem {
  return {
    title: `案件${partial.id}`,
    category: "テスト",
    report_updated_at: null,
    updated_at: "2026-11-30T06:00:00+09:00",
    deliverable_url: null,
    deliverable_label: null,
    ...partial,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderElement(element: ReactElement): HTMLDivElement {
  if (root == null || container == null) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root!.render(element);
  });
  return container!;
}

function unmountElement(): void {
  if (root != null) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
}

afterEach(() => {
  unmountElement();
  container?.remove();
  container = null;
});

function clickButton(host: HTMLElement, selector: string): void {
  const button = host.querySelector(selector) as HTMLButtonElement | null;
  expect(button).not.toBeNull();
  act(() => {
    button!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

describe("要約帯の数字タップ／第4章「全文一覧」が onOpenReports を呼ぶ（d1）", () => {
  function renderHome(spy: { calls: number }, opts: { unread: number; total: number }): HTMLDivElement {
    const noop = () => {};
    return renderElement(
      createElement(InboxHome, {
        waitingCount: 3,
        workingCount: 1,
        unreadReportCount: opts.unread,
        longestWaiting: null,
        onOpenWaiting: noop,
        onOpenReports: () => {
          spy.calls += 1;
        },
        onOpenReportsTab: noop,
        onOpenList: noop,
        onOpenValidation: noop,
        onOpenPlans: noop,
        onOpenFiles: noop,
        totalReportCount: opts.total,
        waitingHasDisplay: false,
        overlayOpen: false,
        waitingSlot: null,
        liveSlot: null,
        queueSlot: null,
        sectionsSlot: null,
        poolHeadSlot: null,
        queueCount: 1,
        todayPlansSlot: null,
        poolSlot: null,
        todayReportsSlot: null,
      }),
    );
  }

  test("要約帯の報告セルをタップすると onOpenReports が呼ばれる", () => {
    const spy = { calls: 0 };
    const host = renderHome(spy, { unread: 2, total: 7 });
    clickButton(host, 'button[aria-label="報告の一覧を開く（未読 2件）"]');
    expect(spy.calls).toBe(1);
  });

  test("第4章「全文一覧」をタップすると onOpenReports が呼ばれる", () => {
    const spy = { calls: 0 };
    const host = renderHome(spy, { unread: 2, total: 7 });
    clickButton(host, 'button[aria-label="報告の全文一覧（7件）を開く"]');
    expect(spy.calls).toBe(1);
  });

  test("未読0件でも要約帯の報告セルをタップすると onOpenReports が呼ばれる", () => {
    const spy = { calls: 0 };
    const host = renderHome(spy, { unread: 0, total: 7 });
    clickButton(host, 'button[aria-label="報告の一覧を開く（未読 0件）"]');
    expect(spy.calls).toBe(1);
  });
});

describe("数字タップ経路で開いたシートは未読すべてが展開される（d1、subtask 2246）", () => {
  // App の openReportsSheet と同じ式で initialExpandedIds を決める。
  const items = [
    item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
    item({ id: 2, report_updated_at: "2026-11-30T05:45:00+09:00" }),
    item({ id: 3, report_updated_at: "2026-11-30T05:00:00+09:00" }),
  ];
  const lastSeenMs = new Date("2026-11-30T05:30:00+09:00").getTime();
  const newestMs = new Date("2026-11-30T06:12:00+09:00").getTime();

  function renderSheet(initialExpandedIds: readonly number[], marks: number[]): HTMLDivElement {
    return renderElement(
      createElement(ReportListSheet, {
        items,
        now: NOW,
        lastSeenMs,
        onMarkRead: (ms: number) => {
          marks.push(ms);
        },
        onOpenItem: () => {},
        renderBody: (i: ReportSheetItem) => `本文${i.id}`,
        onClose: () => {},
        initialExpandedIds,
      }),
    );
  }

  test("未読ありで数字タップ相当の初期状態から開くと未読すべてが展開される", () => {
    const marks: number[] = [];
    // App の openReportsSheet が渡す値と同じ（未読すべて）。
    const focusIds = unreadReportIds(items, lastSeenMs);
    expect(focusIds).toEqual([1, 2]);
    const host = renderSheet(focusIds, marks);
    // 未読（本文1・本文2）は両方とも展開される。既読（本文3）は
    // 畳まれたまま。
    expect(host.textContent).toContain("本文1");
    expect(host.textContent).toContain("本文2");
    expect(host.textContent).not.toContain("本文3");
    expect(host.querySelectorAll('button[aria-expanded="true"]').length).toBe(2);
    expect(host.querySelectorAll('button[aria-expanded="false"]').length).toBe(1);
    // 開いた瞬間の既読化（subtask 2071）も走る。
    expect(marks).toEqual([newestMs]);
  });
});

describe("閉じるときの既読化（d2）", () => {
  const items = [
    item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
    item({ id: 2, report_updated_at: "2026-11-30T05:45:00+09:00" }),
    item({ id: 3, report_updated_at: "2026-11-30T05:00:00+09:00" }),
  ];
  const lastSeenMs = new Date("2026-11-30T05:30:00+09:00").getTime();
  const allReadMs = new Date("2026-11-30T07:00:00+09:00").getTime();
  const newestMs = new Date("2026-11-30T06:12:00+09:00").getTime();
  const secondMs = new Date("2026-11-30T05:45:00+09:00").getTime();
  const CLOSE_BUTTON = 'button[aria-label="結果報告の一覧を閉じる"]';

  function renderSheet(opts: {
    initialExpandedId?: number | null;
    initialExpandedIds?: readonly number[] | null;
    lastSeen: number;
    marks: number[];
    onClose: () => void;
  }): HTMLDivElement {
    return renderElement(
      createElement(ReportListSheet, {
        items,
        now: NOW,
        lastSeenMs: opts.lastSeen,
        onMarkRead: (ms: number) => {
          opts.marks.push(ms);
        },
        onOpenItem: () => {},
        renderBody: (i: ReportSheetItem) => `本文${i.id}`,
        onClose: opts.onClose,
        initialExpandedId: opts.initialExpandedId ?? null,
        initialExpandedIds: opts.initialExpandedIds ?? null,
      }),
    );
  }

  test("数字タップ経路相当の初期状態から閉じると現行ルール通り既読化される", () => {
    const marks: number[] = [];
    let closes = 0;
    const host = renderSheet({
      // App の openReportsSheet が渡す値と同じ（未読すべて）。
      initialExpandedIds: unreadReportIds(items, lastSeenMs),
      lastSeen: lastSeenMs,
      marks,
      onClose: () => {
        closes += 1;
      },
    });
    // 開いた瞬間の既読化（subtask 2071）で最新未読まで進んでいる。
    expect(marks).toEqual([newestMs]);
    clickButton(host, CLOSE_BUTTON);
    // 閉じるときの既読化（subtask 1986）：初期展開の報告も「開いた」
    // 扱いで候補に入るため、最新未読の日時でもう一度呼ばれる。
    expect(marks).toEqual([newestMs, newestMs]);
    expect(closes).toBe(1);
  });

  test("未読が無ければ閉じても既読化は起きない", () => {
    const marks: number[] = [];
    let closes = 0;
    const host = renderSheet({
      // 未読が無いとき App は null を渡す（何も展開しない）。
      initialExpandedId: null,
      lastSeen: allReadMs,
      marks,
      onClose: () => {
        closes += 1;
      },
    });
    expect(marks).toEqual([]);
    clickButton(host, CLOSE_BUTTON);
    expect(marks).toEqual([]);
    expect(closes).toBe(1);
  });

  test("行タップ相当（全件既読・initialExpandedId あり）から閉じるとその報告まで既読化される", () => {
    const marks: number[] = [];
    let closes = 0;
    const host = renderSheet({
      initialExpandedId: 2,
      lastSeen: allReadMs,
      marks,
      onClose: () => {
        closes += 1;
      },
    });
    // 未読が無いため開いた瞬間の既読化は起きない。
    expect(marks).toEqual([]);
    clickButton(host, CLOSE_BUTTON);
    // 初期展開で開いた報告（05:45）の日時まで既読化される。
    // 現行ルール（本文を開いた報告とそれ以前が既読）どおり。
    expect(marks).toEqual([secondMs]);
    expect(closes).toBe(1);
  });
});

describe("再オープンで initialExpandedId が再適用される（b）", () => {
  // App は reportSheetOpen が false の間シートを描画しない
  // （App.tsx の `{reportSheetOpen && itemsQuery.data && ...}`）。
  // 開くたびに新規マウントになるため、初期展開の state は開くたびに
  // initialExpandedId から作り直される。常時マウント＋open 切り替え
  // ではないので、再オープン時のリセット漏れは起きない。
  test("違う initialExpandedId で開き直すと展開も変わる", () => {
    const items = [
      item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
      item({ id: 2, report_updated_at: "2026-11-30T05:00:00+09:00" }),
    ];
    // 両方既読にして、展開を決めるのが initialExpandedId だけにする。
    const lastSeen = new Date("2026-11-30T07:00:00+09:00").getTime();
    const renderSheet = (initialExpandedId: number | null) =>
      renderElement(
        createElement(ReportListSheet, {
          items,
          now: NOW,
          lastSeenMs: lastSeen,
          onMarkRead: () => {},
          onOpenItem: () => {},
          renderBody: (i: ReportSheetItem) => `本文${i.id}`,
          onClose: () => {},
          initialExpandedId,
        }),
      );
    // 1回目：id 2 を初期展開で開く。
    let host = renderSheet(2);
    expect(host.textContent).toContain("本文2");
    expect(host.textContent).not.toContain("本文1");
    // 閉じて（アンマウントして）開き直す。
    unmountElement();
    host = renderSheet(1);
    expect(host.textContent).toContain("本文1");
    expect(host.textContent).not.toContain("本文2");
  });
});
