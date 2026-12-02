// D1レビュー指摘の修正（item 69 subtask 2213）のテスト。
//
// #1 成果物「…」メニュー：confirmDeleteFileId のリセット漏れ修正＋
//   メニュー外クリック・Esc で閉じる＋成否を待ってから閉じる。
//   描画は happy-dom＋act で行う（ソース文字列の toContain だけでは
//   クリック遷移を検証できない、というレビュー指摘への対応）。
//   testHappyDomSetup は必ず最初の import にし、react／react-dom／
//   App は下の動的 import で読む（liveTileText2114 と同じ形）。
// #3 仕様書「4. サブタスク」の残要件の切り分け：D1・W3等・現行コード
//   の照合で 5項目とも実装済みと判定したため、ここではその状態を
//   固定する（凡例文なし／ドラッグ説明文は編集モード時のみ／
//   タイトル2行＋タップ全文／チェック・顔・担当の1行化／
//   グリップ一本化で▲▼は編集モード時のみ）。
// #4 詳細ヘッダーの「…」は残件として扱う決定の固定：仕様書§1の
//   「右端に▾と…」のうち「…」は未実装のまま置く（入れる操作の
//   定義が仕様書になく、キューの行の操作シートと重複するため、
//   内容を決めずに増やさない）。タイトル行のモバイル幅は静的に
//   固定し、実機での見た目確認は残件とする。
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
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Root } from "react-dom/client";
import type { SummaryItem } from "./App";

setupHappyDomGlobals();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { spaceQueryClient } = await import("@hatch/space-sdk/client");
const { QueueDetail } = await import("./App");

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

// 2026-11-28 01:00（ローカル時刻・オフセット無し）。detailReorder1905
// と同じ NOW。
const NOW = new Date("2026-11-28T01:00:00");

afterAll(() => teardownHappyDomGlobals());
beforeAll(() => {
  setupHappyDomGlobals();
});

function makeSub(overrides: object = {}) {
  return {
    id: 11,
    title: "動画を見て相談する",
    done: false,
    people: "はなちゃん",
    priority: null,
    action_id: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    sort_order: 0,
    route: null,
    attempts: 1,
    first_pass: null,
    failure_cause: null,
    recovery_method: null,
    failure_outcome: null,
    recovery_detail: null,
    progress_pct: null,
    est_minutes: null,
    progress_done_count: null,
    progress_total_count: null,
    is_returned: false,
    is_homework: false,
    waiting_role: null,
    ...overrides,
  };
}

function makeItem(overrides: Record<string, unknown> = {}): SummaryItem {
  const item = {
    id: 69,
    category: "学習系まとめ",
    title: "学習系まとめの詳細",
    status: null,
    waiting_request_id: null,
    waiting_request: null,
    waiting_listed: false,
    waiting_lifecycle: null,
    latest_waiting_response: null,
    work_availability: null,
    queue_excluded: false,
    queue_cleanup_candidate: false,
    queue_cleanup_hold: false,
    permanent_mission: false,
    homework_default: false,
    priority: "高",
    rank: 9,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: "動画を見て相談する\n1. 動画を見る\n2. 相談する",
    report: "直した動画を確認した。問題なし。",
    report_updated_at: "2026-11-28T00:50:00",
    people: "はなちゃん",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-11-28T00:50:00",
    content_updated_at: "2026-11-28T00:50:00",
    subtasks: [
      makeSub(),
      makeSub({ id: 12, title: "直した動画を確認する", done: true }),
    ],
    files: [
      {
        id: 5,
        name: "相談メモ.pdf",
        url: "https://example.invalid/memo.pdf",
        size_bytes: 1234,
        expires_at: null,
        created_at: "2026-11-28T00:10:00",
      },
      {
        id: 6,
        name: "古いメモ.pdf",
        url: "https://example.invalid/old.pdf",
        size_bytes: 1234,
        expires_at: null,
        created_at: "2026-11-28T00:05:00",
      },
    ],
    subtask_count: 2,
    subtask_done_count: 1,
    has_report: true,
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

function renderStatic(item: SummaryItem): string {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(QueueDetail, {
        item,
        now: NOW,
        onEdit: () => {},
        // 閉じる ▾ は onClose を渡した時だけ出るため、ヘッダーの
        // 表示を確認する静的描画では渡す。
        onClose: () => {},
      }),
    ),
  );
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

function text(): string {
  return container?.textContent ?? "";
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

function hasButton(label: string): boolean {
  return (
    container?.querySelector(`button[aria-label="${label}"]`) != null
  );
}

describe("成果物「…」メニューの確認リセットと閉じる導線（item 69 subtask 2213、D1レビュー指摘1）", () => {
  test("削除の確認を出して「…」で閉じ、開き直すと確認は出ない", () => {
    renderDetail(makeItem());
    clickByLabel("相談メモ.pdfの操作を開く");
    expect(text()).toContain("削除");
    clickByLabel("相談メモ.pdfの登録を削除");
    expect(text()).toContain("このファイルを削除しますか？");
    // 「…」トグルでメニューを閉じる。
    clickByLabel("相談メモ.pdfの操作を開く");
    expect(text()).not.toContain("このファイルを削除しますか？");
    // 開き直すと、いきなり削除確認から始まらない（「削除」から）。
    clickByLabel("相談メモ.pdfの操作を開く");
    expect(hasButton("相談メモ.pdfの登録を削除")).toBe(true);
    expect(text()).not.toContain("このファイルを削除しますか？");
  });

  test("別ファイルのメニューを開くと、前のファイルの確認は残らない", () => {
    renderDetail(makeItem());
    // 古いファイル（2件目）を表示する。
    clickByLabel("古い成果物ファイル1件を表示する");
    clickByLabel("相談メモ.pdfの操作を開く");
    clickByLabel("相談メモ.pdfの登録を削除");
    expect(text()).toContain("このファイルを削除しますか？");
    // 別ファイルの「…」を開く。
    clickByLabel("古いメモ.pdfの操作を開く");
    expect(hasButton("古いメモ.pdfの登録を削除")).toBe(true);
    expect(text()).not.toContain("このファイルを削除しますか？");
    // 前のファイルのメニューは閉じている。
    expect(hasButton("相談メモ.pdfの登録を削除")).toBe(false);
  });

  test("メニュー外タップでメニューが閉じ、確認もリセットされる", () => {
    renderDetail(makeItem());
    clickByLabel("相談メモ.pdfの操作を開く");
    clickByLabel("相談メモ.pdfの登録を削除");
    expect(text()).toContain("このファイルを削除しますか？");
    // 外側タップは fixed オーバーレイの「メニューを閉じる」で受ける
    // （サブタスク行の「…」と同じ作法）。
    clickByLabel("メニューを閉じる");
    expect(text()).not.toContain("このファイルを削除しますか？");
    clickByLabel("相談メモ.pdfの操作を開く");
    expect(hasButton("相談メモ.pdfの登録を削除")).toBe(true);
    expect(text()).not.toContain("このファイルを削除しますか？");
  });

  test("Esc でメニューが閉じ、確認もリセットされる", () => {
    renderDetail(makeItem());
    clickByLabel("相談メモ.pdfの操作を開く");
    clickByLabel("相談メモ.pdfの登録を削除");
    expect(text()).toContain("このファイルを削除しますか？");
    act(() => {
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
        }),
      );
    });
    expect(text()).not.toContain("このファイルを削除しますか？");
    clickByLabel("相談メモ.pdfの操作を開く");
    expect(hasButton("相談メモ.pdfの登録を削除")).toBe(true);
    expect(text()).not.toContain("このファイルを削除しますか？");
  });

  test("「削除する」を押しても成否が分かるまでメニューは閉じない（失敗時は理由を出す）", async () => {
    renderDetail(makeItem());
    clickByLabel("相談メモ.pdfの操作を開く");
    clickByLabel("相談メモ.pdfの登録を削除");
    clickByLabel("相談メモ.pdfの登録の削除を確定する");
    // 送信中（テスト環境では ./actions への POST が失敗する）は
    // メニューが閉じず、確認表示が残る。旧実装は成否を待たずに
    // その場で閉じていた。
    expect(text()).toContain("このファイルを削除しますか？");
    // 失敗が確定するまで待つ（retry: false なので再送で遅れない）。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(text()).toContain("削除できませんでした。もう一度お試しください。");
    expect(text()).toContain("このファイルを削除しますか？");
  });
});

describe("仕様書「4. サブタスク」の残要件は実装済み（item 69 subtask 2213、D1レビュー指摘3の切り分け）", () => {
  test("通常表示では▲▼とグリップは出ない（編集モード時のみ）", () => {
    const html = renderStatic(makeItem());
    expect(html).not.toContain("を前へ移動");
    expect(html).not.toContain("を後ろへ移動");
    expect(html).not.toContain("を掴んで並べ替え");
    // ソース側：▲▼とグリップは編集モードの間だけ出す。
    // W3（sub 1881）で並べ替え専用の reorderMode は廃止され、
    // 編集モード（editMode）に一本化された。判定の趣旨
    // （編集モードの間だけ出す）は同じ。
    const listBlock = appSource.slice(
      appSource.indexOf("export function SubtaskList"),
      appSource.indexOf("/* サブタスク並べ替え（guide45）の見切り時間"),
    );
    expect(listBlock).toContain("{editMode && !s.done && editingId !== s.id && (");
    expect(listBlock).toContain("を前へ移動");
  });

  test("ドラッグ説明文は常時出ない（編集モード時のみ）", () => {
    const html = renderStatic(makeItem());
    expect(html).not.toContain("掴んでドラッグ");
    // ソース側：説明文は {editMode && (...)} の直下にある。
    // W3（sub 1881）で reorderMode は廃止され editMode に
    // 一本化された。公開側の文面は D1 基点より後の整理で
    // 「⠿を掴んでドラッグ、または行の▲▼で順番を入れ替え」へ
    // 変わっている（趣旨：説明文は並べ替えモード時のみ）。
    const listBlock = appSource.slice(
      appSource.indexOf("export function SubtaskList"),
      appSource.indexOf("/* サブタスク並べ替え（guide45）の見切り時間"),
    );
    const textIdx = listBlock.indexOf("⠿を掴んでドラッグ");
    expect(textIdx).toBeGreaterThan(0);
    const gateIdx = listBlock.lastIndexOf("{editMode && (", textIdx);
    expect(gateIdx).toBeGreaterThan(0);
    expect(textIdx - gateIdx).toBeLessThan(200);
  });

  test("タイトルは2行まで＋タップで全文、担当は顔つきで1行にまとまる", () => {
    const html = renderStatic(makeItem());
    // 行タップで開くボタンがあり、閉じている間は2行まで。
    // 公開側のボタン文言は D1 基点より後の整理で「詳しい情報を開く」
    // から「操作を開く」へ変わっている（行タップで開く点は同じ）。
    expect(html).toContain(
      "サブタスク「動画を見て相談する」の操作を開く",
    );
    expect(html).toContain("line-clamp-2");
    // ソース側：タイトルと担当アイコン（SubtaskPeopleLine）は同じ
    // ボタンの内側にあり、担当は顔＋名前の1行。
    const listBlock = appSource.slice(
      appSource.indexOf("export function SubtaskList"),
      appSource.indexOf("/* サブタスク並べ替え（guide45）の見切り時間"),
    );
    expect(listBlock).toContain("<SubtaskPeopleLine s={s} now={now} />");
    const peopleLine = appSource.slice(
      appSource.indexOf("function SubtaskPeopleLine"),
      appSource.indexOf("export function SubtaskList"),
    );
    expect(peopleLine).toContain("<PersonAvatar");
  });

  test("凡例文は詳細のサブタスク欄に出ない（「推定 約○分」は別置き）", () => {
    const html = renderStatic(makeItem());
    // キュー行の進捗バー用の凡例文は、詳細のサブタスク欄には出ない。
    expect(html).not.toContain("濃い帯＝進捗");
    // 集計ヘッダーは「サブタスク N/M 完了」＋細バーだけで、凡例は無い。
    const progressSource = readFileSync(
      join(import.meta.dir, "inbox", "ItemDetail.tsx"),
      "utf8",
    );
    expect(progressSource).toContain("{done}/{total} 完了");
    expect(progressSource).not.toContain("濃い帯＝進捗");
  });
});

describe("詳細ヘッダーの「…」は残件として扱う（item 69 subtask 2213、D1レビュー指摘4）", () => {
  test("詳細ヘッダーに「…」メニューは無い（決定の固定）", () => {
    const html = renderStatic(makeItem());
    // 対応待ちカード側のヘッダーメニュー（「その他の操作」）は、
    // キュー詳細のヘッダーには無い。閉じる ▾ はある。
    expect(html).not.toContain("その他の操作");
    expect(html).toContain("詳細を閉じる");
    const headerBlock = appSource.slice(
      appSource.indexOf("export function ItemDetailHeader"),
      appSource.indexOf("export function QueueDetail"),
    );
    expect(headerBlock).not.toContain("その他の操作");
  });

  test("タイトル行は折り返し表示で、右端の操作群は縮まない", () => {
    const html = renderStatic(makeItem());
    // タイトルは min-w-0 flex-1 break-words で折り返し、右端の
    // 状態チップ＋閉じる ▾ は shrink-0 で潰れない。
    expect(html).toContain("vis-detail-title min-w-0 flex-1 break-words");
    expect(html).toContain("flex shrink-0 items-center gap-2");
  });
});
