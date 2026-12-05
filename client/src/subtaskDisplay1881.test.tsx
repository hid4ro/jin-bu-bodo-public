// W3 サブタスク表示の整理（item 69 subtask 1881）。
// 仕様の正は waiting_clutter_integration_20261129.md の W3 の節と
// consult_kuronyan_waiting_clutter_20261129.md のサブタスク節。
// - 初期折りたたみ＋「0/1」＋高さ4pxの細いバー
// - 行は状態の印＋タイトル（2行まで）＋担当アイコン、最低44px
// - サブタスク見出し右の「編集」押下時のみチェック操作・グリップ・
//   上下矢印・追加欄と「追加」ボタンを出す
// - 各行のコピー・編集・削除は44px角の「…」へ
// 行の描画そのものは useState のため、モードの切り替えはソース文面
// で確認する（W1・W2 と同じ扱い）。
// 2042 の旧形（チェック欄常時表示・行タップ展開に操作ボタン・
// 「並べ替え」ボタン・「＋追加」常時表示）を固定していたテストは
// waitingDetail2028.test.tsx 側を W3 形へ更新済み。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { ItemCard, QueueDetail, SubtaskList } from "./App";
import type { Item, SummaryItem } from "./App";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const itemDetailSource = readFileSync(
  join(import.meta.dir, "inbox", "ItemDetail.tsx"),
  "utf8",
);

const NOW = new Date("2026-11-28T01:00:00+09:00");

function makeSub(overrides: object = {}) {
  return {
    id: 11,
    title: "確認サブタスク",
    done: false,
    people: "ひろむ",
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

function renderSubtaskList(subtasks: object[]) {
  const item = {
    id: 78,
    title: "進捗ボード UI改善",
    status: "対応待ち",
    rank: 1,
    rank_restore_pending: false,
    subtasks,
  } as unknown as Item;
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(SubtaskList, {
        item,
        activityMap: new Map(),
        now: NOW,
        hideAggregateHeader: true,
        expandableRows: true,
      }),
    ),
  );
}

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 78,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: null,
    waiting_request: null,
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
    next_step: "実機で表示を確認する",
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

function renderItemCard(item: SummaryItem, extra: object = {}) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(ItemCard, {
        item,
        now: NOW,
        onEdit: () => {},
        activityMap: new Map(),
        ...extra,
      }),
    ),
  );
}

describe("W3：通常行（描画）", () => {
  test("状態の印＋タイトル＋担当アイコンだけで、最低44px", () => {
    const html = renderSubtaskList([
      makeSub(),
      makeSub({ id: 12, title: "もう1件のサブタスク", sort_order: 1 }),
    ]);
    // 左は44pxの状態の印（未完了は○）。
    expect(html).toContain("w-11");
    expect(html).toContain("○");
    // チェック操作は通常時は出ない。
    expect(html).not.toContain('type="checkbox"');
    // タイトルは2行まで。
    expect(html).toContain("line-clamp-2");
    // 担当アイコンは22px。名前の文字は出さない。
    expect(html).toContain("width:22px");
    expect(html).toContain('title="ひろむ"');
    expect(html).not.toContain("truncate");
    // 各行の右端に44px角の「…」がある。
    expect(html).toContain("の操作を開く");
    expect(html).toContain("h-11 w-11");
    // メニューを開く前はコピー／編集／削除の文字は出ない。
    expect(html).not.toContain("の確認用テキストをコピー");
    expect(html).not.toContain("を削除");
    // 行は最低44px（左の印・「…」とも min-h-11）。
    expect(html).toContain("min-h-11");
    // タイトルタップは詳しい情報の開閉（操作の開閉ではない）。
    expect(html).toContain("の詳しい情報を開く");
  });

  test("行の「…」は44px角のボタン（描画）", () => {
    const html = renderSubtaskList([makeSub()]);
    expect(html).toContain(
      'class="flex h-11 w-11 items-center justify-center rounded-md text-base font-bold',
    );
  });

  test("ひろむ担当にも詳細一覧でそのサブタスクの進捗を出す", () => {
    // 旧仕様ではひろむ担当のバーが非表示だった。担当に関わらず
    // 個々のサブタスクで進捗を確認できるようにする。
    const html = renderSubtaskList([
      makeSub({ start_at: "2026-11-28T00:30:00+09:00", est_minutes: 60 }),
    ]);
    expect(html).toContain('title="ひろむ"');
    expect(html).toContain('aria-valuenow="50"');
    expect(html).toContain(
      'aria-label="サブタスク「確認サブタスク」の進捗 50%（目安）"',
    );
  });
});

describe("W3：編集モードの gating（ソース）", () => {
  test("「編集」ボタンが見出し右にあり、モードを切り替える", () => {
    expect(appSource).toContain(
      "const [editMode, setEditMode] = useState(false);",
    );
    expect(appSource).toContain("{editMode ? \"完了\" : \"編集\"}");
    expect(appSource).toContain("サブタスクの編集を始める");
    expect(appSource).toContain("サブタスクの編集を終える");
    // 旧・「並べ替え」ボタン（ラベルと aria-label）は無い。
    expect(appSource).not.toContain("{editMode ? \"完了\" : \"並べ替え\"}");
    expect(appSource).not.toContain("サブタスクの並べ替えを始める");
    expect(appSource).not.toContain("サブタスクの並べ替えを終える");
  });

  test("チェック操作・グリップは編集モードの間だけ", () => {
    // 左の欄は編集モードでグリップ＋チェック、通常時は状態の印。
    expect(appSource).toContain("{editMode ? (");
    expect(appSource).toContain('{s.done ? "✓" : "○"}');
    // チェックボックスの aria-label は編集モードの分岐の中にある。
    const editStart = appSource.indexOf("{editMode ? (");
    const editBlock = appSource.slice(editStart, editStart + 3000);
    expect(editBlock).toContain('type="checkbox"');
  });

  test("▲▼と追加欄は編集モードの間だけ", () => {
    expect(appSource).toContain(
      "{editMode && !s.done && editingId !== s.id && (",
    );
    // 追加は editMode の中で「＋追加」から開く。
    expect(appSource).toContain("{editMode &&");
    expect(appSource).toContain("へのサブタスク追加を開く");
    // 編集モードを抜けるときは追加フォームも閉じる。
    expect(appSource).toContain("if (editMode) setAddOpen(false);");
  });

  test("各行のコピー／編集／削除は「…」メニューの中（ソース）", () => {
    expect(appSource).toContain(
      "const [menuRowId, setMenuRowId] = useState<number | null>(null);",
    );
    expect(appSource).toContain("サブタスク「${s.title}」の操作を開く");
    expect(appSource).toContain("の確認用テキストをコピー");
    expect(appSource).toContain("サブタスク「${s.title}」を編集");
    expect(appSource).toContain("サブタスク「${s.title}」を削除");
    // 削除はメニューの中で確認を挟む。
    expect(appSource).toContain("このサブタスクを削除しますか？");
    expect(appSource).toContain("サブタスク「${s.title}」を削除する");
    // メニュー項目は44px以上の行ボタン。
    expect(appSource).toContain(
      'className="block min-h-11 w-full px-3 py-2.5 text-left text-sm font-bold text-[var(--text)]"',
    );
  });

  test("行タップで開くのは補足の表示だけ（ソース）", () => {
    const openIdx = appSource.indexOf(
      "{openRowId === s.id && !editMode && pendingDoneId == null && (",
    );
    expect(openIdx).toBeGreaterThanOrEqual(0);
    const openBlock = appSource.slice(openIdx, openIdx + 600);
    expect(openBlock).toContain("{subMeta(s)}");
    expect(openBlock).not.toContain("CopyButton");
    expect(openBlock).not.toContain("startEditing(s)");
    expect(openBlock).not.toContain("setConfirmDeleteId(s.id)");
  });
});

describe("W3：「0/1」＋高さ4pxの細いバー", () => {
  test("進捗バーは4px（h-1）の共用部品", () => {
    expect(itemDetailSource).toContain(
      "export function SubtaskProgressBar({",
    );
    expect(itemDetailSource).toContain(
      'className="mt-1.5 h-1 overflow-hidden rounded-full"',
    );
    // ItemDetailProgress は共用部品のバーを使う（旧 h-1.5 は無い）。
    expect(itemDetailSource).toContain(
      "<SubtaskProgressBar done={done} total={total} />",
    );
    expect(itemDetailSource).not.toContain("h-1.5 overflow-hidden");
  });

  test("対応待ち詳細の開閉行の下に4pxバーが出る（描画）", () => {
    const item = makeItem({ subtask_count: 1, subtask_done_count: 0 });
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("サブタスク 0/1");
    expect(html).toContain("サブタスク進捗 0/1");
    expect(html).toContain('role="progressbar"');
  });

  test("0件のときは空のバーを出さない（描画）", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("サブタスク 0/0");
    expect(html).not.toContain("サブタスク進捗");
  });
});

describe("W3：QueueDetail は作業用の展開詳細のため折りたたみを付けない", () => {
  test("QueueDetail ではサブタスク一覧がそのまま出る（描画）", () => {
    const item = {
      ...makeItem(),
      subtasks: [
        makeSub(),
        makeSub({ id: 12, title: "もう1件のサブタスク", sort_order: 1 }),
      ],
    } as unknown as SummaryItem;
    const html = renderToStaticMarkup(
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
    expect(html).toContain("確認サブタスク");
    expect(html).toContain("もう1件のサブタスク");
    expect(html).toContain("サブタスクの編集を始める");
    // 折りたたみの開閉行は無い。
    expect(html).not.toContain("▸ サブタスクを表示");
    expect(html).not.toContain("▾ サブタスクを隠す");
  });
});
