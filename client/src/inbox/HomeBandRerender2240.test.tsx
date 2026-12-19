// subtask 2240（2026-12-03、item 294）の再現・回帰テスト。実機確認
// （sub 2239）で本人が「逆転しとる！」とコメントしてやり直しになった件。
//
// 実機の再現条件：
// - ボードを開いた時点では確認依頼が最多（例：5件）で、帯の並びは
//   [確認依頼, 報告（未読）, 作業中] に固定される。
// - その後、本人が確認依頼カードを「済み」にして確認依頼が 5 → 2 件
//   へ減り、帯の件数が [2, 4, 1] になる。
// - このときスクショでは 2件が最大・4件が中サイズと、値の大小
//   （4 > 2）と表示サイズ（2 > 4）が逆転していた。
//
// 検証する仕様（本人の確定ルール）：
// - 数字の大きさは並び位置ではなく件数の値で決める。同数は必ず同サイズ。
// - 並び順は開いた瞬間に固定する現行ルールは維持してよい。ただし件数が
//   後から変わっても、サイズは現在の値に追従して逆転しないこと。
// - [108, 3, 0] のような桁数混在でも、小さい件数が大きい件数より
//   大きく見える逆転は起こさないこと。
//
// 土台の作法は tileLabelWrap2201.test.tsx と同じ
// （testHappyDomSetup を最初の import にし、react／Home は動的 import）。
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
import type { Root } from "react-dom/client";

setupHappyDomGlobals();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { InboxHome, bandNumberFontPxAt } = await import("./Home");

// happy-dom には IntersectionObserver が無いため、Home の章監視
// effect 用に最小のスタブを置く（描画の成否には影響しない）。
class FakeIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as Record<string, unknown>).IntersectionObserver =
  FakeIntersectionObserver;

afterAll(() => teardownHappyDomGlobals());

beforeAll(() => {
  setupHappyDomGlobals();
});

type BandCounts = {
  waiting: number;
  working: number;
  unread: number;
};

function renderHome(
  root: Root,
  counts: BandCounts,
  overrides?: Partial<Parameters<typeof InboxHome>[0]>,
): void {
  const noop = () => {};
  act(() => {
    root.render(
      createElement(InboxHome, {
        waitingCount: counts.waiting,
        workingCount: counts.working,
        unreadReportCount: counts.unread,
        longestWaiting: null,
        onOpenWaiting: noop,
        onOpenReports: noop,
        onOpenReportsTab: noop,
        onOpenList: noop,
        onOpenValidation: noop,
        onOpenPlans: noop,
        onOpenFiles: noop,
        totalReportCount: 0,
        waitingHasDisplay: false,
        overlayOpen: false,
        waitingSlot: null,
        liveSlot: null,
        queueSlot: null,
        sectionsSlot: null,
        poolHeadSlot: null,
        queueCount: 0,
        todayPlansSlot: null,
        poolSlot: null,
        todayReportsSlot: null,
        ...overrides,
      }),
    );
  });
}

/* 帯のセルの数字 span（.vis-num）へ React が渡した font-size を読む。
   セルは aria-label の接頭辞（確認依頼／報告の一覧／作業中の案件）
   で特定する。
   【読み方の注意】happy-dom の CSS パーサは clamp() を解釈できず、
   style.fontSize への代入が黙って捨てられる（実測：50px は残るが
   clamp(...) は "" になる）。そのため inline style からは読めず、
   React が要素に付けた props（__reactProps$* の style）から読む。
   これはテスト専用の観測方法で、製品コードには影響しない。 */
function bandNumberFontSize(
  container: HTMLElement,
  ariaPrefix: string,
): string {
  const button = container.querySelector(
    `[aria-label^="${ariaPrefix}"]`,
  ) as HTMLElement | null;
  const num = button?.querySelector(".vis-num") as HTMLElement | null;
  if (!num) return "";
  const propsKey = Object.keys(num).find((k) =>
    k.startsWith("__reactProps$"),
  );
  const style = propsKey
    ? (num as unknown as Record<string, { style?: { fontSize?: string } }>)[
        propsKey
      ]?.style
    : undefined;
  return style?.fontSize ?? "";
}

/* 帯の並び順を、帯（role=navigation, aria-label=概要）内の
   ボタンの aria-label の接頭辞の並びで読む。 */
function bandOrder(container: HTMLElement): string[] {
  const band = container.querySelector(
    '[role="navigation"][aria-label="概要"]',
  ) as HTMLElement | null;
  if (!band) return [];
  return Array.from(band.querySelectorAll("button")).map((b) => {
    const label = b.getAttribute("aria-label") ?? "";
    if (label.startsWith("確認依頼")) return "waiting";
    if (label.startsWith("報告の一覧")) return "reports";
    if (label.startsWith("作業中の案件")) return "working";
    return label;
  });
}

function mountHome(counts: BandCounts): {
  container: HTMLElement;
  root: Root;
} {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  renderHome(root, counts);
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
});

test("いまの今日の帯と新しい報告が各タブへのショートカットになる", () => {
  const counts = { waiting: 0, working: 0, unread: 1 };
  const { container, root } = mountHome(counts);
  const opened: string[] = [];
  try {
    renderHome(root, counts, {
      todayProgress: { hands: [], done: 0, start_at: 0 },
      now: new Date(0),
      onOpenPlans: () => opened.push("今日"),
      onOpenReportsTab: () => opened.push("報告"),
      onOpenValidation: () => opened.push("案件と検証"),
    });
    const today = container.querySelector<HTMLButtonElement>(".bplus-today-strip")!;
    expect(today.querySelectorAll("i")).toHaveLength(24);
    const reports = Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent?.startsWith("新しい報告"))!;
    act(() => { today.click(); reports.click(); });
    expect(opened).toEqual(["今日", "報告"]);

  } finally {
    act(() => root.unmount());
  }
});

describe("要約帯：マウント後の件数変化でもサイズは値に追従する（subtask 2240）", () => {
  test("実機シナリオ：マウント [5,4,1] → 済みタップ後 [2,4,1] で逆転しない", () => {
    const { container, root } = mountHome({
      waiting: 5,
      working: 1,
      unread: 4,
    });
    try {
      // マウント時点：5 > 4 > 1 で、確認依頼が最大サイズ。
      expect(bandNumberFontSize(container, "確認依頼")).toBe(
        "clamp(34px, 20.5vw, 81px)",
      );
      expect(bandNumberFontSize(container, "報告の一覧")).toBe(
        "clamp(28px, 16vw, 65px)",
      );
      expect(bandOrder(container)).toEqual([
        "waiting",
        "reports",
        "working",
      ]);

      // 済みタップで確認依頼が 5 → 2 件へ（同じルートへ再描画）。
      renderHome(root, { waiting: 2, working: 1, unread: 4 });

      // 並びは開いた瞬間で固定（確認依頼が先頭のまま）が、大きさは
      // 現在の値に追従し、4件が2件より大きくなる。
      expect(bandOrder(container)).toEqual([
        "waiting",
        "reports",
        "working",
      ]);
      expect(bandNumberFontSize(container, "報告の一覧")).toBe(
        "clamp(34px, 20.5vw, 81px)",
      );
      expect(bandNumberFontSize(container, "確認依頼")).toBe(
        "clamp(28px, 16vw, 65px)",
      );
      expect(bandNumberFontSize(container, "作業中の案件")).toBe(
        "clamp(22px, 12.5vw, 49px)",
      );
      // 実効 px でも逆転しない（実機幅 390px 級と 320px 級）。
      for (const width of [320, 390]) {
        expect(
          bandNumberFontPxAt(4, [2, 4, 1], width),
        ).toBeGreaterThan(bandNumberFontPxAt(2, [2, 4, 1], width));
        expect(
          bandNumberFontPxAt(2, [2, 4, 1], width),
        ).toBeGreaterThan(bandNumberFontPxAt(1, [2, 4, 1], width));
      }
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  test("新規マウント [2,4,1]：並びは値の大きい順、大きさも値順", () => {
    const { container, root } = mountHome({
      waiting: 2,
      working: 1,
      unread: 4,
    });
    try {
      expect(bandOrder(container)).toEqual([
        "reports",
        "waiting",
        "working",
      ]);
      expect(bandNumberFontSize(container, "報告の一覧")).toBe(
        "clamp(34px, 20.5vw, 81px)",
      );
      expect(bandNumberFontSize(container, "確認依頼")).toBe(
        "clamp(28px, 16vw, 65px)",
      );
      expect(bandNumberFontSize(container, "作業中の案件")).toBe(
        "clamp(22px, 12.5vw, 49px)",
      );
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  test("同数は再描画後も同じ大きさ", () => {
    const { container, root } = mountHome({
      waiting: 5,
      working: 1,
      unread: 1,
    });
    try {
      renderHome(root, { waiting: 2, working: 1, unread: 1 });
      expect(bandNumberFontSize(container, "報告の一覧")).toBe(
        bandNumberFontSize(container, "作業中の案件"),
      );
      expect(bandNumberFontSize(container, "報告の一覧")).toBe(
        "clamp(28px, 16vw, 65px)",
      );
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  test("桁数混在でも実効 px は値の大小と逆転しない（全幅）", () => {
    for (const width of [320, 360, 390, 430, 768, 1280]) {
      // [2,4,1]：4 > 2 > 1 の順序が全幅で保たれる。
      expect(bandNumberFontPxAt(4, [2, 4, 1], width)).toBeGreaterThan(
        bandNumberFontPxAt(2, [2, 4, 1], width),
      );
      expect(bandNumberFontPxAt(2, [2, 4, 1], width)).toBeGreaterThan(
        bandNumberFontPxAt(1, [2, 4, 1], width),
      );
      // [108,3,0]：108件は3件以上、3件は0件以上（同サイズ可）。
      expect(
        bandNumberFontPxAt(108, [108, 3, 0], width),
      ).toBeGreaterThanOrEqual(bandNumberFontPxAt(3, [108, 3, 0], width));
      expect(
        bandNumberFontPxAt(3, [108, 3, 0], width),
      ).toBeGreaterThanOrEqual(bandNumberFontPxAt(0, [108, 3, 0], width));
    }
  });

  test("タップ時のコールバックが維持される（subtask 2312、P2-3）", () => {
    let reportsOpened = 0;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      const noop = () => {};
      act(() => {
        root.render(
          createElement(InboxHome, {
            waitingCount: 5,
            workingCount: 1,
            unreadReportCount: 4,
            longestWaiting: null,
            onOpenWaiting: noop,
            onOpenReports: () => {
              reportsOpened += 1;
            },
            onOpenReportsTab: noop,
            onOpenList: noop,
            onOpenValidation: noop,
            onOpenPlans: noop,
            onOpenFiles: noop,
            totalReportCount: 0,
            waitingHasDisplay: false,
            overlayOpen: false,
            waitingSlot: null,
            liveSlot: null,
            queueSlot: null,
            sectionsSlot: null,
            poolHeadSlot: null,
            queueCount: 0,
            todayPlansSlot: null,
            poolSlot: null,
            todayReportsSlot: null,
          }),
        );
      });
      const band = container.querySelector(
        '[role="navigation"][aria-label="概要"]',
      ) as HTMLElement | null;
      const buttons = band ? Array.from(band.querySelectorAll("button")) : [];
      expect(buttons.length).toBe(3);
      // 3セルともクリックでき、報告セルは一覧を開く。確認依頼・
      // 作業中セルは章へのスクロールで、例外が出ないことも確認する。
      for (const button of buttons) {
        act(() => {
          button.click();
        });
      }
      expect(reportsOpened).toBe(1);
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });
});

test("案件とシートの履歴を戻ると、直前の画面が復元される", async () => {
  const { useBoardNavigation } = await import("./boardNavigation");
  window.history.replaceState(null, "", "#past/reports");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  let navigation!: ReturnType<typeof useBoardNavigation>;
  function Harness() {
    navigation = useBoardNavigation();
    return null;
  }

  try {
    act(() => root.render(createElement(Harness)));
    const start = window.history.length;
    act(() => navigation.openItem(12));
    expect(window.location.hash).toBe("#item-12");
    expect(window.history.length).toBe(start + 1);
    act(() => navigation.openSheet("edit"));
    expect(window.location.hash).toBe("#item-12");
    expect(navigation.route.sheet).toBe("edit");

    await act(async () => { navigation.close(); });
    expect(navigation.route.sheet).toBeUndefined();
    expect(navigation.route.itemId).toBe(12);

    await act(async () => { window.history.back(); });
    expect(navigation.route).toEqual({ view: "past/reports" });
    expect(window.location.hash).toBe("#past/reports");
  } finally {
    act(() => root.unmount());
    window.history.replaceState(null, "", "#now");
  }
});
