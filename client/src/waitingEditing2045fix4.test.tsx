// 一覧が新版に追いついた瞬間にフォームが再マウントされ、差し替えの
// お知らせも入力も無言で消える退行の修正（item 69 subtask 2045 fix4、
// Claude再レビュー指摘(d)後半）。
//
// Claudeが fix3（c6c55a3）をブラウザに描画して試した再レビュー：
// 基本の4動作は通ったが、差し替えのお知らせが出ている状態で一覧の
// item が新版に追いつくと、お知らせが消え、入力が無言で破棄され、
// ピンも外れた。切り替えボタンを押していないのに新版へ切り替わって
// しまった。原因は WaitingQuestionsForm の key が生の item の
// request_id（item.waiting_request?.request_id）を見ているため、
// 一覧の request_id が変わるとフォームが再マウントされること。
// 表示ピンは item.id だけを見る設計（ピンが立っている間は旧版を
// 表示し続ける）なのに、key だけが生の request_id を見ていた。
//
// 対応：
// - key を表示中の依頼の request_id
//   （displayWaitingItem.waiting_request?.request_id）にする。
// - お知らせが出ている間（requestReplaced）は入力が無くてもピンを
//   保持し、表示版を旧版のまま凍結する。お知らせだけが出て入力が
//   無い間は従来のピン条件（hasAnyInput && expanded）ではピンが
//   立たず、一覧が追いついた瞬間に表示版ごと新版へ移ってお知らせ
//   が消えていた。fix3 の意図「お知らせを出している間だけピンを
//   保持する」を入力の有無によらず満たす。畳む・切り替えボタン・
//   解決のいずれかで外れる有界な保持は変わらない。
// - 「新しい依頼を表示する」を押すと表示が即座に新版へ変わること
//   （切り替えボタンでピンを外し、表示版が最新へ追従する）。
//
// 描画は happy-dom＋act で行う。renderToStaticMarkup では effect
// で動くピンも再マウントも再現できないため。testHappyDomSetup は
// 必ず最初の import にし、さらに react／react-dom／App は下の動的
// import で読むこと。Bun では静的 import の評価順だけでは react-dom
// の読み込みが setup より先になり、React 19 が input イベント非対応
// と判断して textarea の onChange が発火しなくなる（実測：probe3fix4
// で動的 import なら発火することを確認）。
import { teardownHappyDomGlobals } from "./testHappyDomSetup";
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import type { Root } from "react-dom/client";
import type { SummaryItem } from "./App";

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { WaitingList } = await import("./App");

// グローバルの用意と後始末は testHappyDomSetup に任せる。
afterAll(() => teardownHappyDomGlobals());

const NOW = new Date("2026-11-28T01:00:00+09:00");

function makeRequest(
  overrides: object = {},
): NonNullable<SummaryItem["waiting_request"]> {
  return {
    request_id: "req-2045-fix4",
    kind: "standalone",
    state: "open",
    created_at: "2026-11-28T00:00:00",
    source_operation_id: null,
    published_at: "2026-11-28T00:00:00",
    published: true,
    target_version: "v1",
    instruction: "これでいいか確認してほしい",
    instruction_auto: false,
    answer_mode: "standalone",
    target_subtask_id: null,
    target_label: null,
    prerequisites: null,
    done_criteria: null,
    questions: [
      {
        text: "どちらがいい？",
        options: ["A案", "B案"],
        allow_free_text: true,
      },
      { text: "自由記述でどうぞ", options: [], allow_free_text: true },
    ],
    answers: null,
    ...overrides,
  };
}

function makeItemV1(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 78,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: "req-2045-fix4",
    waiting_request: makeRequest(),
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      request_id: "req-2045-fix4",
      kind: "standalone",
      created_at: "2026-11-28T00:00:00",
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
    updated_at: "2026-11-28T00:30:00",
    content_updated_at: "2026-11-28T00:00:00",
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

// 差し替え後の新版。request_id が変わり、質問文も変える（表示が
// 旧版か新版かを文面で読めるようにする）。
function makeItemV2(): SummaryItem {
  return makeItemV1({
    waiting_request_id: "req-2045-fix4-new",
    waiting_request: makeRequest({
      request_id: "req-2045-fix4-new",
      instruction: "新しい依頼の内容を確認してほしい",
      questions: [
        {
          text: "新しい質問は？",
          options: ["C案", "D案"],
          allow_free_text: true,
        },
      ],
    }),
    waiting_lifecycle: {
      stage: "awaiting_response",
      request_id: "req-2045-fix4-new",
      kind: "standalone",
      created_at: "2026-11-28T00:00:00",
      resolved_at: null,
      resolved_kind: null,
      resolved_operation_id: null,
    },
  });
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderList(items: SummaryItem[], allItems: SummaryItem[]) {
  if (root == null || container == null) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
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
  return container!;
}

afterEach(() => {
  if (root != null) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
});

// 自由記述（質問2）の入力欄へ文字を入れる。React の onChange を
// 通すため、ネイティブの setter で値を置いて input イベントを送る。
function typeIntoFreeText(host: HTMLElement, value: string) {
  const textarea = host.querySelector(
    'textarea[id^="q-free-78-1-"]',
  ) as HTMLTextAreaElement | null;
  expect(textarea).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(textarea, value);
    textarea!.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  return textarea!;
}

function clickSwitchButton(host: HTMLElement) {
  const button = host.querySelector(
    'button[aria-label*="新しい依頼を表示する"]',
  ) as HTMLButtonElement | null;
  expect(button).not.toBeNull();
  act(() => {
    button!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

describe("差し替えのお知らせは一覧の更新で消えない（fix4）", () => {
  test("入力が無くても、一覧が新版に追いついた後もお知らせが残る", () => {
    const v1 = makeItemV1();
    const v2 = makeItemV2();
    const host = renderList([v1], [v1]);
    expect(host.textContent).toContain("どちらがいい？");
    expect(host.textContent).not.toContain("差し替わりました");
    // 最新だけが先に新版へ（別クエリの更新タイミングのずれの再現）。
    renderList([v1], [v2]);
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    // 一覧が新版に追いつく。切り替えボタンを押していないのに
    // お知らせが消えて新版へ切り替わってはならない。
    renderList([v2], [v2]);
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    expect(host.textContent).toContain("どちらがいい？");
    expect(host.textContent).not.toContain("新しい質問は？");
  });

  test("入力があっても、一覧が新版に追いついた後もお知らせと入力が残る", () => {
    const v1 = makeItemV1();
    const v2 = makeItemV2();
    const host = renderList([v1], [v1]);
    const textarea = typeIntoFreeText(host, "メモ書き");
    expect(textarea.value).toBe("メモ書き");
    renderList([v1], [v2]);
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    renderList([v2], [v2]);
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    const after = host.querySelector(
      'textarea[id^="q-free-78-1-"]',
    ) as HTMLTextAreaElement | null;
    expect(after).not.toBeNull();
    expect(after!.value).toBe("メモ書き");
  });

  test("「新しい依頼を表示する」を押すと表示が即座に新版へ変わる", () => {
    const v1 = makeItemV1();
    const v2 = makeItemV2();
    const host = renderList([v1], [v1]);
    typeIntoFreeText(host, "メモ書き");
    renderList([v1], [v2]);
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    // 一覧も新版に追いついた状態で切り替える（実機では同じクエリ
    // の更新で一覧は既に新版）。
    renderList([v2], [v2]);
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    clickSwitchButton(host);
    expect(host.textContent).toContain("新しい質問は？");
    expect(host.textContent).not.toContain("どちらがいい？");
    expect(host.textContent).not.toContain("差し替わりました");
  });
});
