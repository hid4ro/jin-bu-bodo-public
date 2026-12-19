// 一覧と詳細の両方を開いていると、片方の「新しい依頼を表示する」
// を押しても切り替わらない退行の修正（item 69 subtask 2045 fix5、
// Claude再レビュー指摘1・2）。
//
// Claudeが fix4（b737280）を描画ハーネスで試した再レビュー：
// 片方の画面だけなら合格（お知らせと入力が残る／お知らせ中に入力
// を消しても残る／切り替え1回で変わる／解決で固まらない）。しか
// し両方を開くと、入力した側のボタンを6回押しても両方とも古い
// ままだった。原因は fix4 のピン条件（expanded && (hasAnyInput ||
// requestReplaced)）：入力していない側もお知らせ表示のために自
// 分のピンを立てるため、switchToLatest が外せるのは押した側のピ
// ンだけで、もう片方が握り続ける。
//
// 対応：
// - 切り替えを案件単位にする（waitingEditingStore の
//   requestWaitingSwitchToLatest）。全持ち主のピンを外すため、
//   どちらの画面のボタンでも1回で両方が最新へ切り替わる。
// - 各フォームは入力の有無をストアへ登録する
//   （setWaitingInputPresence）。切り替え時に自分以外の持ち主の
//   入力があればイベントに othersHadInput を載せ、切り替わった
//   先のフォーム（request_id 変化で再マウントされた被害側）が
//   マウント直後のチェックで拾って「入力していた内容は破棄し
//   ました」のお知らせを出す。黙って消さないための通知で、起
//   点側には出さない。
// - やり直しパネル側の「新しい依頼を表示する」
//   （reopenWithLatestRequest）からも同じ案件単位の切り替えを
//   呼ぶ。従来はパネルを開き直すだけでピンが残り、フォーム側
//   のボタンをもう一度押す必要があった（指摘2）。
//
// 描画は happy-dom＋act（fix4 と同じ基盤）。testHappyDomSetup は
// 必ず最初の import にし、react／react-dom／App は動的 import で
// 読むこと（理由は fix4 テストの冒頭コメント参照）。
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

// 【fix6 軽微点、Google AI Studioレビュー】動的 import の前にもう一
// 度 setupHappyDomGlobals() を呼び、土台を張り直してから読み
// 込む（先行ファイルの teardown 済みでも安全側に倒す）。
setupHappyDomGlobals();

const { act, createElement, Fragment } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { WaitingList, QueueDetail } = await import("./App");

// この土台を使う2つ目のファイルなので、先行ファイル（fix4）の
// afterAll で外されたグローバルを beforeAll で登録し直す（理由
// は testHappyDomSetup の冒頭コメント参照）。
beforeAll(() => {
  setupHappyDomGlobals();
});

afterAll(() => teardownHappyDomGlobals());

const NOW = new Date("2026-11-28T01:00:00+09:00");

function makeRequest(
  overrides: object = {},
): NonNullable<SummaryItem["waiting_request"]> {
  return {
    request_id: "req-2045-fix5",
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
    waiting_request_id: "req-2045-fix5",
    waiting_request: makeRequest(),
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      request_id: "req-2045-fix5",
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
    waiting_request_id: "req-2045-fix5-new",
    waiting_request: makeRequest({
      request_id: "req-2045-fix5-new",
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
      request_id: "req-2045-fix5-new",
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

function ensureRoot() {
  if (root == null || container == null) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  return container!;
}

// 一覧（WaitingList）と詳細（QueueDetail）を同じ画面に描く。
// 実機のホームで確認依頼の一覧とキュー詳細が同時に出る構成の
// 再現。latest の進み方は呼び出し側の props でずらす（一覧の
// items／allItems と詳細の item は別の取得タイミングで新版へ
// 追いつく）。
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
  if (root != null) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
});

function side(host: HTMLElement, id: string): HTMLElement {
  const el = host.querySelector(`#${id}`) as HTMLElement | null;
  expect(el).not.toBeNull();
  return el!;
}

// 自由記述（質問2）の入力欄へ文字を入れる。React の onChange を
// 通すため、ネイティブの setter で値を置いて input イベントを
// 送る（fix4 テストと同じ）。
function typeIntoFreeText(
  scope: HTMLElement,
  value: string,
  itemId = 78,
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

function freeTextValue(scope: HTMLElement, itemId = 78): string | null {
  const textarea = scope.querySelector(
    `textarea[id^="q-free-${itemId}-1-"]`,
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

describe("両方の画面を開いているときの切り替え（fix5）", () => {
  test("片方のボタンを1回押すと両方が切り替わり、下書きのあった側へ破棄を知らせる", () => {
    const v1 = makeItemV1();
    const v2 = makeItemV2();
    const host = renderBoth({
      listItems: [v1],
      allItems: [v1],
      detailItem: v1,
    });
    const listSide = side(host, "list-side");
    const detailSide = side(host, "detail-side");
    expect(listSide.textContent).toContain("どちらがいい？");
    expect(detailSide.textContent).toContain("どちらがいい？");
    // 両方の画面に入力する。
    typeIntoFreeText(listSide, "メモ書き");
    typeIntoFreeText(detailSide, "詳細メモ");
    expect(freeTextValue(listSide)).toBe("メモ書き");
    expect(freeTextValue(detailSide)).toBe("詳細メモ");
    // 最新だけが先に新版へ（取得タイミングのずれの再現）。
    renderBoth({ listItems: [v1], allItems: [v2], detailItem: v2 });
    expect(listSide.textContent).toContain("確認依頼が差し替わりました");
    expect(detailSide.textContent).toContain("確認依頼が差し替わりました");
    expect(freeTextValue(listSide)).toBe("メモ書き");
    expect(freeTextValue(detailSide)).toBe("詳細メモ");
    // 一覧も新版に追いつく。両方ともお知らせと入力が残る。
    renderBoth({ listItems: [v2], allItems: [v2], detailItem: v2 });
    expect(listSide.textContent).toContain("確認依頼が差し替わりました");
    expect(detailSide.textContent).toContain("確認依頼が差し替わりました");
    expect(listSide.textContent).toContain("どちらがいい？");
    expect(detailSide.textContent).toContain("どちらがいい？");
    // 一覧側（入力した側）のボタンを1回押す。fix4 では自分のピ
    // ンしか外れず、詳細側が握り続けて両方とも古いままだった。
    const buttons = switchButtons(listSide);
    expect(buttons.length).toBe(1);
    clickButton(buttons[0]!);
    // 両方が即座に新版へ切り替わる。
    expect(listSide.textContent).toContain("新しい質問は？");
    expect(detailSide.textContent).toContain("新しい質問は？");
    expect(listSide.textContent).not.toContain("どちらがいい？");
    expect(detailSide.textContent).not.toContain("どちらがいい？");
    expect(listSide.textContent).not.toContain("差し替わりました");
    expect(detailSide.textContent).not.toContain("差し替わりました");
    // 下書きがあった詳細側には、破棄したことを知らせる（黙って
    // 消さない）。起点の一覧側には出さない。
    expect(detailSide.textContent).toContain("破棄しました");
    expect(listSide.textContent).not.toContain("破棄しました");
  });

  test("やり直しパネルのボタンを1回押すと切り替わる", () => {
    // 切り替えイベントは共用ストアに残るため、前のテストと案件
    // id を分けて隔離する。
    const v1 = makeItemV1({
      id: 79,
      waiting_request_id: "req-2045-fix5-b",
      waiting_request: makeRequest({ request_id: "req-2045-fix5-b" }),
      waiting_lifecycle: {
        stage: "awaiting_response",
        request_id: "req-2045-fix5-b",
        kind: "standalone",
        created_at: "2026-11-28T00:00:00",
        resolved_at: null,
        resolved_kind: null,
        resolved_operation_id: null,
      },
    });
    const v2 = makeItemV1({
      id: 79,
      waiting_request_id: "req-2045-fix5-b-new",
      waiting_request: makeRequest({
        request_id: "req-2045-fix5-b-new",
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
        request_id: "req-2045-fix5-b-new",
        kind: "standalone",
        created_at: "2026-11-28T00:00:00",
        resolved_at: null,
        resolved_kind: null,
        resolved_operation_id: null,
      },
    });
    const host = renderList([v1], [v1]);
    expect(host.textContent).toContain("どちらがいい？");
    // フォームの「やり直し」からパネルを開く。
    const redoButton = host.querySelector(
      'button[aria-label*="やり直しを依頼する"]',
    ) as HTMLButtonElement | null;
    expect(redoButton).not.toBeNull();
    clickButton(redoButton!);
    const redoComment = host.querySelector(
      'textarea[id^="redo-comment-79-"]',
    );
    expect(redoComment).not.toBeNull();
    // パネルを開いたまま依頼が差し替わる。最新が先に進み、一覧
    // も追いつくが、表示はピンで旧版のまま凍結される。
    renderList([v1], [v2]);
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    renderList([v2], [v2]);
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    expect(host.textContent).toContain("どちらがいい？");
    expect(host.textContent).not.toContain("新しい質問は？");
    // 切り替えボタンはフォーム側とパネル側の2つ出る。DOM 順で
    // 後ろ（パネル内）の方を押す。
    const buttons = switchButtons(host);
    expect(buttons.length).toBe(2);
    clickButton(buttons[1]!);
    // 1回でフォームの表示が新版へ切り替わる（fix4 以前はパネル
    // が閉じるだけで、フォーム側のボタンの押し直しが必要だっ
    // た）。
    expect(host.textContent).toContain("新しい質問は？");
    expect(host.textContent).not.toContain("どちらがいい？");
    // 【fix6 軽微点、Google AI Studioレビュー】パネル自体も開いたまま
    // 新版になっていること：やり直し入力欄が残り（閉じていな
    // い）、差し替えの告知と切り替えボタンが消えている（パネル
    // のスナップショットが新版へ切り替わり、送信を止める条件
    // が解けた）。
    expect(
      host.querySelector('textarea[id^="redo-comment-79-"]'),
    ).not.toBeNull();
    expect(host.textContent).not.toContain(
      "この画面からは送信できません",
    );
    expect(switchButtons(host).length).toBe(0);
  });
});
