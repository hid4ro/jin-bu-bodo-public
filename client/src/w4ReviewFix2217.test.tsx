// W4レビュー指摘の修正（item 69 subtask 2217）のテスト。
//
// あいすたんレビュー（sub 2210、要修正）の指摘1・2への対応：
// #1 固定バーの「方式」と「可視」の分離。旧形は showFixedBar 1つに
//   畳んでおり、詳細が画面外に出た瞬間にインライン行が挿入されて
//   高さが変わりガタつくうえ、入力中の ActionSheet がアンマウント
//   されて消えた。修正後は useFixedBar（方式）と answerDetailVisible
//   （可視）を分け、画面外に出てもインラインへ戻さず、バーだけ
//   非表示にする。シートの分岐も useFixedBar で行い、開いている間は
//   画面外に出ても消えない。
// #2 監視対象を詳細コンテナ全体（data-queue-detail）にする。確認
//   カードだけを見ていると、詳細の後半（「編集」ボタン行・末尾
//   スペーサー）までスクロールしたときにバーが消えてしまう。
// 描画は happy-dom＋act で行う（SSR 静的描画だけでは可視の変化を
//   検証できない、というレビュー指摘への対応）。IntersectionObserver
//   はテスト用のモックで差し替え、非表示／再表示を発火させる。
// testHappyDomSetup は必ず最初の import にし、react／react-dom／
// App は下の動的 import で読む（d1ReviewFix2213 と同じ形）。
import {
  setupHappyDomGlobals,
  teardownHappyDomGlobals,
} from "./testHappyDomSetup";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Root } from "react-dom/client";
import type { SummaryItem } from "./App";

setupHappyDomGlobals();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { QueueDetail } = await import("./App");

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

// 2026-11-28 01:00（ローカル時刻・オフセット無し）。subtaskAnswerBar1882
// と同じ NOW。
const NOW = new Date("2026-11-28T01:00:00+09:00");

afterAll(() => teardownHappyDomGlobals());
beforeAll(() => {
  setupHappyDomGlobals();
});

/* IntersectionObserver のモック。observe した対象と、発火した
   可視状態を記録する。App 側は `typeof IntersectionObserver ===
   "undefined"` で存在確認をしてから使うため、グローバルへ置く。 */
type ObserverEntryLike = { isIntersecting: boolean; target: Element };
class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  target: Element | null = null;
  constructor(
    private callback: (entries: ObserverEntryLike[]) => void,
  ) {
    MockIntersectionObserver.instances.push(this);
  }
  observe(target: Element) {
    this.target = target;
  }
  unobserve() {}
  disconnect() {}
  fire(isIntersecting: boolean) {
    if (this.target == null) return;
    this.callback([{ isIntersecting, target: this.target }]);
  }
}

const globalRecord = globalThis as unknown as Record<string, unknown>;
const originalObserver = globalRecord["IntersectionObserver"];
globalRecord["IntersectionObserver"] = MockIntersectionObserver;
afterAll(() => {
  if (originalObserver === undefined) delete globalRecord["IntersectionObserver"];
  else globalRecord["IntersectionObserver"] = originalObserver;
});

beforeEach(() => {
  MockIntersectionObserver.instances = [];
});

function makeRequest(
  overrides: object = {},
): NonNullable<SummaryItem["waiting_request"]> {
  return {
    request_id: "r1",
    instruction: "この内容で進めてよいか確認してください",
    instruction_auto: false,
    answer_mode: "standalone",
    target_subtask_id: null,
    target_label: null,
    target_version: null,
    prerequisites: null,
    done_criteria: null,
    questions: null,
    published: true,
    ...overrides,
  } as unknown as NonNullable<SummaryItem["waiting_request"]>;
}

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 78,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: "r1",
    waiting_request: makeRequest(),
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      created_at: "2026-11-28T00:00:00",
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

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderDetail(item: SummaryItem) {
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
        createElement(QueueDetail, {
          item,
          now: NOW,
          onEdit: () => {},
        }),
      ),
    );
  });
  return container;
}

afterEach(() => {
  if (root != null) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container != null) {
    container.remove();
    container = null;
  }
});

function hasFixedBar(): boolean {
  return container?.querySelector(".vis-answerbar") != null;
}

function hasInlineArea(): boolean {
  return container?.querySelector(".vis-confirm-area") != null;
}

function hasSheet(): boolean {
  // ActionSheet は document.body へポータル描画するため、描画先の
  // コンテナではなく document 全体で探す。
  return document.querySelector('[role="dialog"]') != null;
}

function clickByLabel(label: string) {
  const button = container?.querySelector(
    `button[aria-label="${label}"]`,
  ) as HTMLButtonElement | null;
  expect(button).not.toBeNull();
  act(() => {
    button!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

function fireVisible(isIntersecting: boolean) {
  const observer = MockIntersectionObserver.instances.at(-1);
  expect(observer).toBeDefined();
  act(() => {
    observer!.fire(isIntersecting);
  });
}

describe("W4修正 #2：監視対象は詳細コンテナ全体", () => {
  test("observer は data-queue-detail の要素を監視する（確認カード単体ではない）", () => {
    renderDetail(makeItem());
    const observer = MockIntersectionObserver.instances.at(-1);
    expect(observer).toBeDefined();
    expect(observer!.target).not.toBeNull();
    expect(
      (observer!.target as Element).hasAttribute("data-queue-detail"),
    ).toBe(true);
    // 監視対象は詳細のルートで、確認カード（data-waiting-answer-card
    // の要素）そのものではない。カードは詳細の中にある。
    expect(
      (observer!.target as Element).hasAttribute("data-waiting-answer-card"),
    ).toBe(false);
    expect(
      observer!.target!.querySelector("[data-waiting-answer-card]"),
    ).not.toBeNull();
  });
});

describe("W4修正 #1：画面外に出てもインラインへ戻らない", () => {
  test("詳細が見えている間は固定バーが出て、インライン行は出ない", () => {
    renderDetail(makeItem());
    expect(hasFixedBar()).toBe(true);
    expect(hasInlineArea()).toBe(false);
  });

  test("詳細が画面外に出たらバーだけ消え、インライン行は挿入されない", () => {
    renderDetail(makeItem());
    expect(hasFixedBar()).toBe(true);
    fireVisible(false);
    // バーだけ非表示になる。
    expect(hasFixedBar()).toBe(false);
    // インラインのボタン行は出ない（出ると高さが変わりガタつく）。
    expect(hasInlineArea()).toBe(false);
  });

  test("再び見えたら固定バーが戻る", () => {
    renderDetail(makeItem());
    fireVisible(false);
    expect(hasFixedBar()).toBe(false);
    fireVisible(true);
    expect(hasFixedBar()).toBe(true);
    expect(hasInlineArea()).toBe(false);
  });

  test("シートを開いている間に画面外に出ても、シートは消えない", () => {
    renderDetail(makeItem());
    clickByLabel("「進捗ボード UI改善」を済みにする");
    expect(hasSheet()).toBe(true);
    fireVisible(false);
    // ActionSheet は方式（useFixedBar）で分岐しているため、画面外に
    // 出てもアンマウントされず、入力中のシートが残る。
    expect(hasSheet()).toBe(true);
    // インラインへも戻らない。
    expect(hasInlineArea()).toBe(false);
    fireVisible(true);
    expect(hasSheet()).toBe(true);
  });
});

describe("W4修正：分岐は可視ではなく方式で行う（ソース）", () => {
  test("インライン／シートの分岐条件に showFixedBar は使われていない", () => {
    // 旧形は `{showFixedBar ? (` でバー⇔インラインとシート⇔
    // CollapsibleRegion を切り替えていた。修正後は両方とも
    // useFixedBar での分岐で、showFixedBar はバーの表示だけに使う。
    expect(appSource).not.toContain("{showFixedBar ? (");
    expect(appSource).toContain("{useFixedBar ? (");
    expect(appSource).toContain("showFixedBar && (");
  });

  test("祝福アニメーション中は closePanel が閉じ操作を弾く", () => {
    // 確定ボタンと「キャンセル」は celebrating 中に無効化済みだが、
    // 背景タップ・×・下スワイプ・Escape は直接 closePanel を呼ぶため、
    // closePanel 側のガードが要る。タイマーが握る closePanel は
    // celebrating が false の時点のクロージャのため閉じられる。
    expect(appSource).toMatch(
      /const closePanel = useCallback\(\(\) => \{\s*if \(celebrating\) return;/,
    );
  });
});
