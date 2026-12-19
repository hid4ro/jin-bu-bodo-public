// 「コメントを添える」独立導線（item 69 subtask 2045 fix7、
// ディベート統合案の質問なし仕様・2026-12-01 本人決定）。
//
// 確定仕様（debate_final_plan 15行目）：質問なし依頼は「済＋
// 脇に控えめな『コメントを添える』（任意、押した時だけ開く、
// 空でも確定可）＋やり直し」。fix6 までの実装はボタンが済／
// やり直しの2つだけで、コメントは済ボタンの確認パネル内の
// 欄（sub 1632 由来）で付ける形だった。fix7 で独立ボタンを
// 追加し、カード内に開くコメント欄はパネルの欄と state
// （doneComment）と下書き保存（item×依頼キー）を共有する。
//
// → テスト(a)：質問なし依頼のカードに「コメントを添える」
// ボタンが出て、押すとカード内にコメント入力欄が開く。
// → テスト(b)：カード内の欄に書いた内容が、済の確認パネル
// を開いたときにパネル側の欄へ引き継がれている。
// → テスト(c)：質問あり依頼のカードには「コメントを添え
// る」ボタンが出ない（質問の自由入力がコメントを兼ねる）。
//
// 描画は happy-dom＋act（fix4〜fix6 と同じ基盤）。動的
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
const { WaitingList } = await import("./App");

beforeAll(() => {
  setupHappyDomGlobals();
});

afterAll(() => teardownHappyDomGlobals());

const NOW = new Date("2026-12-01T18:00:00+09:00");

function makeRequest(
  overrides: object = {},
): NonNullable<SummaryItem["waiting_request"]> {
  return {
    request_id: "req-2045-fix7",
    kind: "standalone",
    state: "open",
    created_at: "2026-12-01T00:00:00",
    source_operation_id: null,
    published_at: "2026-12-01T00:00:00",
    published: true,
    target_version: "v1",
    instruction: "これでいいか確認してほしい",
    instruction_auto: false,
    answer_mode: "standalone",
    target_subtask_id: null,
    target_label: null,
    prerequisites: null,
    done_criteria: null,
    questions: [],
    answers: null,
    ...overrides,
  };
}

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 82,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: "req-2045-fix7",
    waiting_request: makeRequest(),
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      request_id: "req-2045-fix7",
      kind: "standalone",
      created_at: "2026-12-01T00:00:00",
      resolved_at: null,
      resolved_kind: null,
      resolved_operation_id: null,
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
    next_step:
      "実機で表示を確認する\n1. 問題なければOK\nOKなら「済」を押してください",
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

function lifecycle(requestId: string) {
  return {
    stage: "awaiting_response",
    request_id: requestId,
    kind: "standalone",
    created_at: "2026-12-01T00:00:00",
    resolved_at: null,
    resolved_kind: null,
    resolved_operation_id: null,
  } as SummaryItem["waiting_lifecycle"];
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

function renderList(items: SummaryItem[], allItems: SummaryItem[]) {
  const host = ensureRoot();
  act(() => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(WaitingList, {
          items,
          allItems,
          now: NOW,
          onEdit: () => {},
          activityMap: new Map(),
          isUnread: () => false,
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

function commentToggleButton(scope: HTMLElement): HTMLButtonElement | null {
  return scope.querySelector(
    'button[aria-label*="コメントを添える"]',
  ) as HTMLButtonElement | null;
}

function cardCommentField(
  scope: HTMLElement,
  itemId: number,
): HTMLTextAreaElement | null {
  return scope.querySelector(
    `textarea[id^="done-comment-card-${itemId}-"]`,
  ) as HTMLTextAreaElement | null;
}

function panelCommentField(
  scope: HTMLElement,
  itemId: number,
): HTMLTextAreaElement | null {
  return scope.querySelector(
    `textarea[id^="done-comment-${itemId}-"]`,
  ) as HTMLTextAreaElement | null;
}

// 入力欄へ文字を入れる（fix5／fix6 テストと同じ方式：ネイ
// ティブ setter＋input イベント）。
function typeInto(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(textarea, value);
    textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

describe("質問なし依頼の「コメントを添える」独立導線（fix7）", () => {
  test("(a) 質問なし依頼のカードにボタンが出て、押すとコメント入力欄が開く", async () => {
    const item = makeItem({
      id: 82,
      waiting_request_id: "req-2045-fix7-a",
      waiting_request: makeRequest({ request_id: "req-2045-fix7-a" }),
      waiting_lifecycle: lifecycle("req-2045-fix7-a"),
    });
    const host = renderList([item], [item]);
    // 主ボタン（済／やり直し）も並んでいる。
    expect(
      host.querySelector('button[aria-label*="を済みにする"]'),
    ).not.toBeNull();
    expect(
      host.querySelector('button[aria-label*="やり直しを依頼する"]'),
    ).not.toBeNull();
    // 「コメントを添える」ボタンが出ている。押す前はカード
    // 内のコメント欄は無い。
    const toggle = commentToggleButton(host);
    expect(toggle).not.toBeNull();
    expect(toggle!.textContent).toContain("コメントを添える");
    expect(cardCommentField(host, 82)).toBeNull();
    // 押すとコメント入力欄が開く。
    clickButton(toggle!);
    const field = cardCommentField(host, 82);
    expect(field).not.toBeNull();
    expect(field!.value).toBe("");
    // もう一度押すと閉じる（CollapsibleRegion は閉じてから
    // 少し置いてアンマウントするため、待ちを入れてから確認
    // する）。
    clickButton(commentToggleButton(host)!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(cardCommentField(host, 82)).toBeNull();
  });

  test("(b) カード内で書いたコメントが済の確認パネルへ引き継がれる", () => {
    const item = makeItem({
      id: 83,
      waiting_request_id: "req-2045-fix7-b",
      waiting_request: makeRequest({ request_id: "req-2045-fix7-b" }),
      waiting_lifecycle: lifecycle("req-2045-fix7-b"),
    });
    const host = renderList([item], [item]);
    // カード内のコメント欄を開いて書く。
    clickButton(commentToggleButton(host)!);
    const cardField = cardCommentField(host, 83);
    expect(cardField).not.toBeNull();
    typeInto(cardField!, "グローは出ました");
    expect(cardCommentField(host, 83)!.value).toBe("グローは出ました");
    // 済ボタンを押して確認パネルを開く。パネル側のコメント
    // 欄に同じ内容が出ている（state と下書きの共有）。
    const doneButton = host.querySelector(
      'button[aria-label*="を済みにする"]',
    ) as HTMLButtonElement | null;
    expect(doneButton).not.toBeNull();
    clickButton(doneButton!);
    const panelField = panelCommentField(host, 83);
    expect(panelField).not.toBeNull();
    expect(panelField!.value).toBe("グローは出ました");
    // パネル側で直すと、確定送信に使う文面もそちらになる
    // （同じ state を見ている）。
    typeInto(panelField!, "グローは出ませんでした");
    expect(panelCommentField(host, 83)!.value).toBe(
      "グローは出ませんでした",
    );
  });

  test("(c) 質問あり依頼のカードには「コメントを添える」ボタンが出ない", () => {
    const item = makeItem({
      id: 84,
      waiting_request_id: "req-2045-fix7-c",
      waiting_request: makeRequest({
        request_id: "req-2045-fix7-c",
        questions: [
          {
            text: "どちらがいい？",
            options: ["A案", "B案"],
            allow_free_text: true,
          },
        ],
      }),
      waiting_lifecycle: lifecycle("req-2045-fix7-c"),
    });
    const host = renderList([item], [item]);
    // 質問フォームは直置きされている。
    expect(host.textContent).toContain("どちらがいい？");
    expect(host.textContent).toContain("回答して済みにする");
    // 「コメントを添える」ボタンは無い（質問の自由入力がコ
    // メントを兼ねる仕様）。
    expect(commentToggleButton(host)).toBeNull();
  });
});
