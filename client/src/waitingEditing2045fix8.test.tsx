// カード内コメント欄の差し替え検知（item 69 subtask 2045
// fix8、あいすたんの fix7 レビュー指摘への対応）。
//
// 指摘（本丸）：fix7 時点では差し替え検知がパネル側の
// requestChanged（panelOpen のときだけ）しか無く、カード内
// 「コメントを添える」を開いて編集中ピンで表示版（v1）に固
// 定している間に依頼が v2 へ差し替わると、告知も「新しい依
// 頼を表示する」ボタンも出なかった。その状態で「済」を押
// す導線も止まっておらず、無言の入力消失・版ズレ承認の穴
// になっていた。fix8 でカード側にも検知＋告知＋案件単位の
// 切り替えボタンを出し、検知中は主ボタンを無効化する。
//
// → テスト(d)：カード欄を開いてコメント入力中に依頼が差し
// 替わる → 告知と切り替えボタンが出て、済ボタンは無効化さ
// れ、入力は無言で消えず、切り替えボタンを1回押すと新版に
// 切り替わる（起点側に破棄お知らせは出ない）。
// → テスト(e)：カード欄を開いて入力 → 済パネルを開く（カ
// ード欄は閉じる）→ キャンセルで閉じる → ピンが解除され、
// 下書き（コメント）が維持されている。
//
// 描画は happy-dom＋act（fix4〜fix7 と同じ基盤）。動的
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
import { useWaitingEditingIds } from "./waitingEditingStore";

setupHappyDomGlobals();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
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
    request_id: "req-2045-fix8",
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
    id: 85,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: "req-2045-fix8",
    waiting_request: makeRequest(),
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      request_id: "req-2045-fix8",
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
    people: "はなちゃん",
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

function renderList(
  items: SummaryItem[],
  allItems: SummaryItem[],
  yourTurn = false,
  onBackToOverview?: () => void,
) {
  const host = ensureRoot();
  act(() => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: spaceQueryClient },
        createElement(WaitingList, {
          items,
          allItems,
          yourTurn,
          onBackToOverview,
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

// ピンの有無をストアから読むための探り部品（fix3 テストと
// 同じ方式）。
function EditingProbe({ itemId }: { itemId: number }) {
  const ids = useWaitingEditingIds();
  return createElement("span", null, ids.has(itemId) ? "pinned" : "free");
}

function probe(itemId: number): string {
  return renderToStaticMarkup(createElement(EditingProbe, { itemId }));
}

function clickButton(button: HTMLButtonElement) {
  act(() => {
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

async function waitMs(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

test("あなたの番は詳細を閉じて表示し、答えるで質問を開く", async () => {
  const item = makeItem({
    subtask_count: 4,
    subtask_done_count: 1,
    waiting_request: makeRequest({
      target_label: "実機の画面",
      done_criteria: "余白を確認する",
      questions: [{ text: "余白は十分ですか？", options: ["はい"], allow_free_text: true }],
    }),
  });
  const host = renderList([item], [item], true);
  const details = host.querySelector<HTMLElement>(".hdot-you-details")!;
  const primary = host.querySelector<HTMLButtonElement>(".vis-confirm-area .vis-done-btn")!;
  expect(details.hidden).toBe(true);
  const title = host.querySelector("h3");
  const requesterRow = title?.nextElementSibling;
  expect(title?.textContent).toBe("これでいいか確認してほしい");
  const requesterParts = requesterRow?.querySelectorAll("p > span");
  expect(requesterParts).toHaveLength(2);
  expect(requesterParts?.[0]?.textContent).toBe("はなちゃん");
  expect(requesterParts?.[0]?.classList.contains("inline-block")).toBe(true);
  expect(requesterParts?.[1]?.textContent).toContain("00:00");
  expect(requesterParts?.[1]?.matches(".ml-2.inline-block")).toBe(true);
  expect(requesterRow?.querySelector('button[aria-label="その他の操作"]')).not.toBeNull();
  expect(primary.textContent?.trim()).toBe("答える");
  expect(primary.disabled).toBe(false);
  expect(details.contains(primary)).toBe(false);
  expect(details.querySelector("fieldset")?.textContent).toContain("余白は十分ですか？");
  expect(details.querySelector("fieldset")?.textContent).not.toContain("未回答");
  expect(details.querySelector("fieldset")?.textContent).toContain("Q1");
  expect(details.querySelector("fieldset")?.textContent).toContain("その他");
  expect(details.textContent).toContain("サブタスク 1/4");
  expect(details.textContent).toContain("案件名：進捗ボード UI改善");
  expect(details.textContent).toContain("余白を確認する");

  clickButton(primary);
  expect(details.hidden).toBe(false);
  await waitMs(30);
  expect(document.activeElement?.querySelector("fieldset")?.textContent).toContain("余白は十分ですか？");
  const option = Array.from(details.querySelectorAll("fieldset button"))
    .find((button) => button.textContent?.trim() === "はい") as HTMLButtonElement;
  clickButton(option);
  expect(primary.textContent?.trim()).toBe("✓ 済み");
});

test("対応待ちの先頭ピルで詳細から一覧、一覧から概要に戻る", () => {
  const items = [makeItem(), makeItem({ id: 86, title: "次の案件" })];
  let returned = false;
  const host = renderList(items, items, false, () => { returned = true; });
  const pill = () => host.querySelector<HTMLButtonElement>(
    'button[aria-label="対応待ち"], button[aria-label="概要へ戻る"]',
  )!;
  expect(pill().getAttribute("aria-label")).toBe("概要へ戻る");
  const request = host.querySelector<HTMLButtonElement>('button[aria-label$="の内容を確認する"]')!;
  clickButton(request);
  expect(pill().getAttribute("aria-label")).toBe("対応待ち");
  expect(host.querySelectorAll("li[data-flip-key]:not([hidden])")).toHaveLength(1);
  expect(host.querySelector('button[aria-label="対応待ち一覧へ戻る"]')).toBeNull();
  expect(host.querySelector('button[aria-label="その他の操作"]')).not.toBeNull();
  clickButton(pill());
  expect(returned).toBe(false);
  expect(host.querySelectorAll("li[data-flip-key]:not([hidden])")).toHaveLength(2);
  expect(pill().getAttribute("aria-label")).toBe("概要へ戻る");
  clickButton(pill());
  expect(returned).toBe(true);
});

test("あなたの番の 詳細は くわしい情報メニューからも開ける", () => {
  const item = makeItem();
  const host = renderList([item], [item], true);
  const details = host.querySelector<HTMLElement>(".hdot-you-details")!;
  expect(details.hidden).toBe(true);
  clickButton(host.querySelector<HTMLButtonElement>('button[aria-label="その他の操作"]')!);
  const menu = host.querySelector('[role="menu"]')!;
  expect(menu.textContent).toContain("確認用にコピー");
  expect(menu.textContent).toContain("編集");
  const open = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    .find((button) => button.textContent?.trim() === "くわしい情報")!;
  clickButton(open);
  expect(details.hidden).toBe(false);
});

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

function doneButton(scope: HTMLElement): HTMLButtonElement | null {
  return scope.querySelector(
    'button[aria-label*="を済みにする"]',
  ) as HTMLButtonElement | null;
}

function switchButton(scope: HTMLElement): HTMLButtonElement | null {
  return scope.querySelector(
    'button[aria-label*="新しい依頼を表示する"]',
  ) as HTMLButtonElement | null;
}

// 入力欄へ文字を入れる（fix5〜fix7 テストと同じ方式：ネイ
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

describe("カード内コメント欄の差し替え検知（fix8）", () => {
  test("(d) カード欄で入力中に差し替わると告知と切り替えボタンが出て、1回で新版に切り替わる", async () => {
    const v1 = makeItem({
      id: 85,
      waiting_request_id: "req-2045-fix8-d",
      waiting_request: makeRequest({ request_id: "req-2045-fix8-d" }),
      waiting_lifecycle: lifecycle("req-2045-fix8-d"),
    });
    const v2 = makeItem({
      id: 85,
      waiting_request_id: "req-2045-fix8-d-new",
      waiting_request: makeRequest({
        request_id: "req-2045-fix8-d-new",
        instruction: "新しい依頼の内容を確認してほしい",
      }),
      waiting_lifecycle: lifecycle("req-2045-fix8-d-new"),
    });
    const host = renderList([v1], [v1]);
    // カード内のコメント欄を開いて書く（編集中ピンが立つ）。
    clickButton(commentToggleButton(host)!);
    const field = cardCommentField(host, 85);
    expect(field).not.toBeNull();
    typeInto(field!, "v1へのコメント");
    expect(probe(85)).toContain("pinned");
    // ポーリングで依頼が v2 に差し替わる。表示はピンで v1 に
    // 固定されたまま、latest だけが v2 になる。
    renderList([v2], [v2]);
    // 告知が出て、切り替えボタンが出る。表示はまだ v1。
    expect(host.textContent).toContain("確認依頼が差し替わりました");
    expect(host.textContent).toContain("これでいいか確認してほしい");
    expect(switchButton(host)).not.toBeNull();
    // 検知中は「済」が無効化され、旧版のコメントが新版への
    // 承認として送れる状態になっていない。
    expect(doneButton(host)).not.toBeNull();
    expect(doneButton(host)!.disabled).toBe(true);
    // 入力は無言で消えていない（欄に残っている）。
    expect(cardCommentField(host, 85)).not.toBeNull();
    expect(cardCommentField(host, 85)!.value).toBe("v1へのコメント");
    // 切り替えボタンを1回押すと新版に切り替わる。
    clickButton(switchButton(host)!);
    await waitMs(300);
    expect(host.textContent).toContain("新しい依頼の内容を確認してほしい");
    expect(host.textContent).not.toContain("確認依頼が差し替わりました");
    // カード欄は閉じ、ピンは外れ、済は新しい依頼に対して有
    // 効に戻る。起点側なので破棄お知らせは出ない。
    expect(cardCommentField(host, 85)).toBeNull();
    expect(probe(85)).toContain("free");
    expect(doneButton(host)!.disabled).toBe(false);
    expect(host.textContent).not.toContain(
      "入力していた内容は新しい版では使えないため破棄しました",
    );
  });

  test("(e) カード欄で入力→済パネルを開く→キャンセルでピンが外れ、下書きが維持される", async () => {
    const item = makeItem({
      id: 86,
      waiting_request_id: "req-2045-fix8-e",
      waiting_request: makeRequest({ request_id: "req-2045-fix8-e" }),
      waiting_lifecycle: lifecycle("req-2045-fix8-e"),
    });
    const host = renderList([item], [item]);
    // カード内のコメント欄を開いて書く。
    clickButton(commentToggleButton(host)!);
    const cardField = cardCommentField(host, 86);
    expect(cardField).not.toBeNull();
    typeInto(cardField!, "残したいコメント");
    expect(probe(86)).toContain("pinned");
    // 済ボタンを押して確認パネルを開く。コメントはパネル側
    // へ引き継がれ、カード側の入力欄は閉じる。
    clickButton(doneButton(host)!);
    const panelField = panelCommentField(host, 86);
    expect(panelField).not.toBeNull();
    expect(panelField!.value).toBe("残したいコメント");
    expect(commentToggleButton(host)!.getAttribute("aria-expanded")).toBe(
      "false",
    );
    await waitMs(300);
    expect(cardCommentField(host, 86)).toBeNull();
    // パネルが開いている間はピンが立ったまま。
    expect(probe(86)).toContain("pinned");
    // キャンセルで閉じるとピンが解除される。
    const cancel = host.querySelector(
      'button[aria-label="済みの確認をやめる"]',
    ) as HTMLButtonElement | null;
    expect(cancel).not.toBeNull();
    clickButton(cancel!);
    await waitMs(300);
    expect(panelCommentField(host, 86)).toBeNull();
    expect(probe(86)).toContain("free");
    // 下書きは維持されている：カード欄を開き直すと、書いた
    // コメントが下書きから復元される。
    clickButton(commentToggleButton(host)!);
    const reopened = cardCommentField(host, 86);
    expect(reopened).not.toBeNull();
    expect(reopened!.value).toBe("残したいコメント");
  });
});
