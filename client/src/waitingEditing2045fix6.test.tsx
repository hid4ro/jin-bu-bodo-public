// Google AI Studioの fix5 レビュー指摘1・2への対応（item 69 subtask
// 2045 fix6）。
//
// 指摘1（破棄お知らせの誤爆）：fix5 は othersHadInput（真偽値）
// ＋「被害側フォームのマウント後30秒以内なら拾う」ヒューリス
// ティックで、切り替え後に被害側フォームが再マウントされると
// 入力の無かった表示にもお知らせが出た。fix6 ではイベントに
// 「切り替え時点で入力があった被害側の持ち主の集合
// （discardedOwners）」を持たせ、自分の持ち主が含まれていたら
// 1回だけ消費してお知らせを出す。30秒ウィンドウは廃止。
// → テスト(a)：詳細側だけ入力し、一覧側のボタンで切り替える。
// 被害側の詳細にだけお知らせが出て、その後に全部を再マウント
// しても（持ち主が変わった新しいフォームがイベントを拾って
// も）どちらにも誤爆しない。
//
// 指摘2（版だけの差し替え×パネル起点の不整合）：request_id が
// 変わらない版だけの差し替えではフォームは再マウントされず、
// パネル起点ではフォームの入力が残ったまま表示版の変化検知が
// 走り、起点側にも破棄お知らせが出得た。fix6 では切り替えイ
// ベントを全フォームが同じ契約で処理する（自分の入力はリセッ
// トして最新表示へ進む。お知らせは discardedOwners のときだ
// け）。
// → テスト(b)：版だけの差し替えで下書きのあるフォーム＋開い
// たやり直しパネルから、パネル側ボタンを1回押す。フォームが
// 新版に切り替わり、入力はクリアされ、起点側にお知らせが出
// ない。パネルは開いたまま新版になる。
//
// 描画は happy-dom＋act（fix4／fix5 と同じ基盤）。この土台を
// 使う3つ目のファイルなので、動的 import の前と beforeAll の
// 両方で setupHappyDomGlobals() を呼び直す。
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

const { act, createElement, Fragment } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { WaitingList, QueueDetail } = await import("./App");

beforeAll(() => {
  setupHappyDomGlobals();
});

afterAll(() => teardownHappyDomGlobals());

const NOW = new Date("2026-11-28T01:00:00+09:00");

function makeRequest(
  overrides: object = {},
): NonNullable<SummaryItem["waiting_request"]> {
  return {
    request_id: "req-2045-fix6",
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
    id: 80,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: "req-2045-fix6",
    waiting_request: makeRequest(),
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      request_id: "req-2045-fix6",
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

function lifecycle(requestId: string) {
  return {
    stage: "awaiting_response",
    request_id: requestId,
    kind: "standalone",
    created_at: "2026-11-28T00:00:00",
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

function renderBoth(opts: {
  listItems: SummaryItem[];
  allItems: SummaryItem[];
  detailItem: SummaryItem;
}) {
  const host = ensureRoot();
  act(() => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(
          Fragment,
          null,
          createElement(
            "div",
            { id: "list-side" },
            createElement(WaitingList, {
              items: opts.listItems,
              allItems: opts.allItems,
              now: NOW,
              onEdit: () => {},
              activityMap: new Map(),
              isUnread: () => false,
            }),
          ),
          createElement(
            "div",
            { id: "detail-side" },
            createElement(QueueDetail, {
              item: opts.detailItem,
              now: NOW,
              onEdit: () => {},
            }),
          ),
        ),
      ),
    );
  });
  return host;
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

function side(host: HTMLElement, id: string): HTMLElement {
  const el = host.querySelector(`#${id}`) as HTMLElement | null;
  expect(el).not.toBeNull();
  return el!;
}

// 自由記述（質問2）の入力欄へ文字を入れる（fix5 テストと同じ
// 方式：ネイティブ setter＋input イベント）。
function typeIntoFreeText(
  scope: HTMLElement,
  value: string,
  itemId: number,
) {
  const textarea = scope.querySelector(
    `textarea[id^="q-free-${itemId}-1-"]`,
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

function freeTextValue(
  scope: HTMLElement,
  itemId: number,
  index = 1,
): string | null {
  const textarea = scope.querySelector(
    `textarea[id^="q-free-${itemId}-${index}-"]`,
  ) as HTMLTextAreaElement | null;
  return textarea?.value ?? null;
}

function clickButton(button: HTMLButtonElement) {
  act(() => {
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

function switchButtons(scope: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    scope.querySelectorAll('button[aria-label*="新しい依頼を表示する"]'),
  ) as HTMLButtonElement[];
}

describe("破棄お知らせの宛先と起点の統一（fix6）", () => {
  test("(a) 切り替え後に再マウントされても、入力の無かった側にはお知らせが出ない", () => {
    const v1 = makeItemV1({
      id: 80,
      waiting_request_id: "req-2045-fix6-a",
      waiting_request: makeRequest({ request_id: "req-2045-fix6-a" }),
      waiting_lifecycle: lifecycle("req-2045-fix6-a"),
    });
    const v2 = makeItemV1({
      id: 80,
      waiting_request_id: "req-2045-fix6-a-new",
      waiting_request: makeRequest({
        request_id: "req-2045-fix6-a-new",
        instruction: "新しい依頼の内容を確認してほしい",
        questions: [
          {
            text: "新しい質問は？",
            options: ["C案", "D案"],
            allow_free_text: true,
          },
        ],
      }),
      waiting_lifecycle: lifecycle("req-2045-fix6-a-new"),
    });
    const host = renderBoth({
      listItems: [v1],
      allItems: [v1],
      detailItem: v1,
    });
    const listSide = side(host, "list-side");
    const detailSide = side(host, "detail-side");
    expect(listSide.textContent).toContain("どちらがいい？");
    expect(detailSide.textContent).toContain("どちらがいい？");
    // 詳細側だけ入力する（一覧側は入力しない）。
    typeIntoFreeText(detailSide, "詳細メモ", 80);
    expect(freeTextValue(detailSide, 80)).toBe("詳細メモ");
    // 最新だけが先に新版へ、一覧も追いつく。両方とも差し替えの
    // お知らせが出て、詳細の入力は残る。
    renderBoth({ listItems: [v1], allItems: [v2], detailItem: v2 });
    renderBoth({ listItems: [v2], allItems: [v2], detailItem: v2 });
    expect(listSide.textContent).toContain("確認依頼が差し替わりました");
    expect(detailSide.textContent).toContain("確認依頼が差し替わりました");
    expect(freeTextValue(detailSide, 80)).toBe("詳細メモ");
    // 入力の無い一覧側のボタンを押す（起点＝一覧、被害側＝詳
    // 細）。
    const buttons = switchButtons(listSide);
    expect(buttons.length).toBe(1);
    clickButton(buttons[0]!);
    // 両方が新版へ切り替わり、破棄お知らせは被害側の詳細にだ
    // け出る。
    expect(listSide.textContent).toContain("新しい質問は？");
    expect(detailSide.textContent).toContain("新しい質問は？");
    expect(detailSide.textContent).toContain("破棄しました");
    expect(listSide.textContent).not.toContain("破棄しました");
    // 全部をアンマウントし、新版で描き直す（切り替え後にフォー
    // ムが再マウントされる状況の再現）。fix5 の30秒ヒューリス
    // ティックでは、持ち主の変わった新しいフォームがイベント
    // を拾い、入力の無かった側にもお知らせが誤爆した。fix6
    // では discardedOwners は消費済みで、新しい持ち主は集合
    // に含まれないため、どちらにも出ない。
    unmountAll();
    const host2 = renderBoth({
      listItems: [v2],
      allItems: [v2],
      detailItem: v2,
    });
    const listSide2 = side(host2, "list-side");
    const detailSide2 = side(host2, "detail-side");
    expect(listSide2.textContent).toContain("新しい質問は？");
    expect(detailSide2.textContent).toContain("新しい質問は？");
    expect(listSide2.textContent).not.toContain("破棄しました");
    expect(detailSide2.textContent).not.toContain("破棄しました");
  });

  test("(b) 版だけの差し替えでパネル側ボタンを1回押すと、フォームが新版になり起点側にお知らせが出ない", () => {
    const v1 = makeItemV1({
      id: 81,
      waiting_request_id: "req-2045-fix6-b",
      waiting_request: makeRequest({ request_id: "req-2045-fix6-b" }),
      waiting_lifecycle: lifecycle("req-2045-fix6-b"),
    });
    // 版だけの差し替え：request_id は同じで target_version だ
    // けが変わる。フォームは再マウントされない。
    const v2 = makeItemV1({
      id: 81,
      waiting_request_id: "req-2045-fix6-b",
      waiting_request: makeRequest({
        request_id: "req-2045-fix6-b",
        target_version: "v2",
        instruction: "新しい依頼の内容を確認してほしい",
        questions: [
          {
            text: "新しい質問は？",
            options: ["C案", "D案"],
            allow_free_text: true,
          },
        ],
      }),
      waiting_lifecycle: lifecycle("req-2045-fix6-b"),
    });
    const host = renderList([v1], [v1]);
    expect(host.textContent).toContain("どちらがいい？");
    // フォームに下書きを入れる。
    typeIntoFreeText(host, "メモ書き", 81);
    expect(freeTextValue(host, 81)).toBe("メモ書き");
    // やり直しパネルを開く。
    const redoButton = host.querySelector(
      'button[aria-label*="やり直しを依頼する"]',
    ) as HTMLButtonElement | null;
    expect(redoButton).not.toBeNull();
    clickButton(redoButton!);
    expect(
      host.querySelector('textarea[id^="redo-comment-81-"]'),
    ).not.toBeNull();
    // 版だけの差し替えが届く。最新が先に進み、一覧も追いつく
    // が、表示はピンで旧版のまま凍結される。
    renderList([v1], [v2]);
    expect(host.textContent).toContain("対象の版が差し替わりました");
    renderList([v2], [v2]);
    expect(host.textContent).toContain("対象の版が差し替わりました");
    expect(host.textContent).toContain("どちらがいい？");
    expect(host.textContent).not.toContain("新しい質問は？");
    expect(freeTextValue(host, 81)).toBe("メモ書き");
    // 切り替えボタンはフォーム側とパネル側の2つ。パネル側
    // （DOM順で後ろ）を1回押す。
    const buttons = switchButtons(host);
    expect(buttons.length).toBe(2);
    clickButton(buttons[1]!);
    // フォームが新版へ切り替わり、入力はクリアされる。パネル
    // は開いたまま新版になる。
    expect(host.textContent).toContain("新しい質問は？");
    expect(host.textContent).not.toContain("どちらがいい？");
    expect(freeTextValue(host, 81, 0)).toBe("");
    expect(
      host.querySelector('textarea[id^="redo-comment-81-"]'),
    ).not.toBeNull();
    expect(switchButtons(host).length).toBe(0);
    // 起点側（この画面）には破棄お知らせが出ない。fix5 では表
    // 示版の変化検知がフォームの残った入力を見て、起点側にも
    // 出ていた。
    expect(host.textContent).not.toContain("破棄しました");
  });
});
