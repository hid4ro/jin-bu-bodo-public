// 確認手順の初期表示を subtask 2007 ルールへ復帰させる回帰
// テスト（item 69 subtask 2091、2026-12-01 本人指示）。
//
// 本人が item 289（実機確認）の詳細画面で「デフォでこれ開いて
// るの邪魔」と指摘したのが発端。原因は subtask 2045（ディベー
// ト統合案）で入れた「確認依頼があるときは手順を初期展開にす
// る」（WaitingProcedureText への defaultOpen）で、6項目以上
// の手順でも最初から全開になっていた。新仕様は本人が
// 2026-11-30 に決めた subtask 2007 のルール（本人決定 C）そ
// のもの：手順が5項目以下なら最初から全開、6項目以上は
// 「確認手順を見る（全N項目）」に畳む。依頼の有無では変え
// ない。
//
// ここでは依頼ありの案件で固定する：
// - 7項目：初期表示は畳まれている（畳みボタンが出て手順本文
//   は出ない）。ボタンをタップすると全開になる。
// - 5項目：最初から全開（畳みボタンは出ない）。
//
// 描画は happy-dom＋act（fix4〜fix8 と同じ基盤）。動的
// import の前と beforeAll の両方で setupHappyDomGlobals()
// を呼び直す。
import {
  setupHappyDomGlobals,
  teardownHappyDomGlobals,
} from "./testHappyDomSetup";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import type { Root } from "react-dom/client";
import type { SummaryItem } from "./App";

setupHappyDomGlobals();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { ItemCard } = await import("./App");

beforeAll(() => {
  setupHappyDomGlobals();
});

afterAll(() => teardownHappyDomGlobals());

const NOW = new Date("2026-12-01T18:30:00+09:00");

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 289,
    category: "実機確認",
    title: "マスコット v3.9.47 実機確認",
    status: "対応待ち",
    waiting_request_id: "req-2091",
    waiting_request: {
      request_id: "req-2091",
      instruction: "手順を確認してください",
      instruction_auto: true,
      answer_mode: "legacy",
      target_subtask_id: null,
      target_label: "マスコット",
      target_version: "v3.9.47",
      prerequisites: null,
      done_criteria: null,
    },
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      created_at: "2026-12-01T00:00:00",
      resolved_at: null,
      resolved_kind: null,
    },
    work_availability: null,
    queue_excluded: false,
    queue_cleanup_candidate: false,
    queue_cleanup_hold: false,
    permanent_mission: false,
    homework_default: false,
    priority: "中",
    rank: 1,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: null,
    report: null,
    report_updated_at: null,
    people: "Muse サブエージェント 1",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-12-01T00:30:00",
    content_updated_at: "2026-12-01T00:00:00",
    subtasks: [],
    files: [],
    subtask_count: 0,
    subtask_done_count: 0,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
  };
  return { ...item, ...overrides } as unknown as SummaryItem;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function ensureRoot() {
  if (root == null || container == null) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  return container!;
}

function unmountAll() {
  if (root != null) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
}

function renderExpandedCard(item: SummaryItem) {
  const host = ensureRoot();
  act(() => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(ItemCard, {
          item,
          now: NOW,
          onEdit: () => {},
          activityMap: new Map(),
          compact: true,
          expandedOverride: true,
          onExpandedChange: () => {},
          waitingResponse: {
            latestItem: item,
            onEditingChange: () => {},
          },
        }),
      ),
    );
  });
  return host;
}

afterEach(() => {
  unmountAll();
});

function clickButton(button: HTMLButtonElement) {
  act(() => {
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

function foldButton(scope: HTMLElement): HTMLButtonElement | null {
  const buttons = scope.querySelectorAll("button");
  for (let i = 0; i < buttons.length; i++) {
    const b = buttons[i]!;
    if (b.textContent?.includes("確認手順を見る")) {
      return b;
    }
  }
  return null;
}

describe("subtask 2091：依頼ありでも手順の初期表示は項目数ルールだけ", () => {
  test("7項目は初期表示で畳まれ、タップで全開になる", () => {
    const steps = Array.from(
      { length: 7 },
      (_, i) => `${i + 1}. 手順${i + 1}番`,
    );
    const item = makeItem({
      next_step: `見出し行です\n${steps.join("\n")}`,
    });
    const host = renderExpandedCard(item);
    // 初期表示：畳みボタンだけが出て、手順本文は出ない。
    expect(host.textContent).toContain("確認手順を見る（全7項目）");
    expect(host.textContent).not.toContain("手順7番");
    expect(host.textContent).not.toContain("手順1番");
    const button = foldButton(host);
    expect(button).not.toBeNull();
    expect(button!.getAttribute("aria-expanded")).toBe("false");
    // タップで全開になる。
    clickButton(button!);
    expect(host.textContent).toContain("手順1番");
    expect(host.textContent).toContain("手順7番");
    expect(foldButton(host)).toBeNull();
  });

  test("5項目は最初から全開", () => {
    const steps = Array.from(
      { length: 5 },
      (_, i) => `${i + 1}. 手順${i + 1}番`,
    );
    const item = makeItem({
      next_step: `見出し行です\n${steps.join("\n")}`,
    });
    const host = renderExpandedCard(item);
    expect(host.textContent).toContain("手順1番");
    expect(host.textContent).toContain("手順5番");
    expect(foldButton(host)).toBeNull();
  });
});
