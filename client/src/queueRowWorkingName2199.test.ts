// キュー行への作業中サブタスク名の表示（item 291 フェーズ2、
// subtask 2199、2026-12-02）。
//
// 本人の指摘：キューの行には「次」のサブタスクしか出ておらず、
// 作業中なのに「いま何をやっているか」が行から読めなかった。
// 対応：畳んだ順位あり行に「作業中：」＋名前の1行を足す。
// - 出すのは名前だけ（作業文・進捗数字・推定は subtask 1827 の
//   決定どおり行に出さない。顔アイコンの並びも変えない）
// - 複数件作業中の時は、タイル側・行の進捗バーと同じ物差し
//   （最も遅く開始した1件＝latestStartedLiveSub）を主にし、
//   残りは「ほか◯件」で示す
// - 作業中サブタスクが無い行には何も出さない（幅も取らない）
// - 順位なし行は C1 の従来形を保ち、出さない（「次」行・進捗
//   バーと同じ条件）
// - 展開時は詳細側が担うため出さない
//
// 【断捨離 0b41c78 の本番反映、2026-12-08】上記の「作業中：」
// の行と顔アイコン（QueueRowWorkingFaces／InboxWorkingBadge）は
// Claude Codeの断捨離でキュー行から廃止した。いま何をやっているか
// は状態行の「次：＜いまの手＞」が担い、誰が作業中かは「いま」の
// ライブタイルが担う（重複表示の整理）。このファイルは廃止後の
// 振る舞いを固定する：順位あり行は状態行が1つだけ、順位なし行は
// 状態行が無ければ何も足さない、顔は出ない。
//
// 描画の固定は queueRowC1_1904.test.ts と同じく
// renderToStaticMarkup で行う。fixture は実データ相当の形
// （live_subtasks の最小形＝liveSubtaskShape の全欄＋案件側の
// subtasks 本体も持つ）にする：対象データが無いケースだけの
// テストでは宣言順依存のバグを検出できない前例（sub 2107 の
// TDZ）があるため、作業中サブタスクを持つ行の描画そのものを
// ここで固定する。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { describe, expect, test } from "bun:test";
import { QueueRow, type LiveSub, type SummaryItem } from "./App";

const NOW = new Date("2026-12-02T16:40:00+09:00");

// liveSubtaskShape（server/src/actions.ts）の全欄を持つ実データ
// 相当の作業中サブタスク。NOW の30分前に開始し5分前に更新され
// ているため「確認が必要」（3時間ルール）にはならない。
function workingSub(overrides: object = {}): LiveSub {
  return {
    id: 2199,
    title: "キュー行へ作業中サブタスク名を出す",
    people: "Muse サブエージェント 1",
    start_at: "2026-12-02T16:10:00+09:00",
    end_at: null,
    progress_pct: 40,
    est_minutes: 60,
    progress_done_count: null,
    progress_total_count: null,
    progress_anchor_at: "2026-12-02T16:10:00+09:00",
    route: "サブエージェント",
    first_pass: null,
    is_returned: false,
    paused_at: null,
    active_since: "2026-12-02T16:10:00+09:00",
    worked_seconds: 1800,
    updated_at: "2026-12-02T16:35:00+09:00",
    content_updated_at: "2026-12-02T16:35:00+09:00",
    ...overrides,
  } as unknown as LiveSub;
}

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 291,
    category: "ボード・運用",
    title: "キュー表示の実態整理",
    status: null,
    waiting_request_id: null,
    waiting_request: null,
    waiting_listed: false,
    waiting_lifecycle: null,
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
    next_title: "次のサブタスク名",
    next_startable_title: null,
    report: null,
    report_updated_at: null,
    people: "Muse サブエージェント 1",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-12-02T16:35:00",
    content_updated_at: "2026-12-02T16:35:00",
    subtasks: [],
    files: [],
    subtask_count: 3,
    subtask_done_count: 1,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
  };
  return { ...item, ...overrides } as unknown as SummaryItem;
}

function renderQueueRow(item: SummaryItem, extra: object = {}) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(QueueRow, {
        item,
        now: NOW,
        expanded: false,
        onToggle: () => {},
        onEdit: () => {},
        inSheet: true,
        ...extra,
      }),
    ),
  );
}

describe("キュー行の作業中サブタスク名（subtask 2199・断捨離 0b41c78 後）", () => {
  test("順位あり＋作業中1件：状態行は「次：」1つだけで、「作業中：」の行も顔も出ない", () => {
    const html = renderQueueRow(
      makeItem({ live_subtasks: [workingSub()] }),
    );
    expect(html).toContain("次：次のサブタスク名");
    expect(html).toContain("hdot-queue-note");
    // 作業中サブタスクの名前は行には出ない（「次：」の手が担う）。
    expect(html).not.toContain("作業中：");
    expect(html).not.toContain("キュー行へ作業中サブタスク名を出す");
    // 顔アイコン（1827 の形）も行には出ない。
    expect(html).not.toContain("作業中の担当：Muse サブエージェント 1");
    // 複数件でない時は「ほか◯件」は出ない。
    expect(html).not.toContain("ほか");
  });

  test("順位あり＋作業中2件：「次：」は1つだけで、早い方の作業名も「ほか1件」も出ない", () => {
    const html = renderQueueRow(
      makeItem({
        live_subtasks: [
          workingSub({
            id: 2100,
            title: "先に始めた別の作業",
            start_at: "2026-12-02T15:10:00+09:00",
            progress_pct: 70,
          }),
          workingSub(),
        ],
      }),
    );
    expect(html).toContain("次：次のサブタスク名");
    expect(html).not.toContain("作業中：");
    expect(html).not.toContain("キュー行へ作業中サブタスク名を出す");
    expect(html).not.toContain("ほか1件");
    expect(html).not.toContain("先に始めた別の作業");
  });

  test("順位あり＋作業中なし：「作業中：」の行は出ない", () => {
    const html = renderQueueRow(makeItem({}));
    expect(html).toContain("次：次のサブタスク名");
    expect(html).not.toContain("作業中：");
    expect(html).not.toContain("作業中");
  });

  test("順位なし＋作業中1件：C1 の従来形を保ち「作業中：」は出ない（顔も出ない）", () => {
    const html = renderQueueRow(
      makeItem({ rank: null, live_subtasks: [workingSub()] }),
    );
    expect(html).not.toContain("作業中：");
    expect(html).not.toContain("キュー行へ作業中サブタスク名を出す");
    expect(html).not.toContain("作業中の担当：Muse サブエージェント 1");
  });

  test("展開時：行には「作業中：」を出さない（詳細側が担う）", () => {
    const html = renderQueueRow(
      makeItem({ live_subtasks: [workingSub()] }),
      { expanded: true },
    );
    expect(html).not.toContain("作業中：");
  });

  test("担当がオーナーだけの作業中（顔が出ない）でも状態行は「次：」が出る", () => {
    const html = renderQueueRow(
      makeItem({
        people: "オーナー",
        live_subtasks: [workingSub({ people: "オーナー" })],
      }),
    );
    expect(html).toContain("次：次のサブタスク名");
    expect(html).not.toContain("作業中：");
    expect(html).not.toContain("キュー行へ作業中サブタスク名を出す");
    expect(html).not.toContain("作業中の担当：");
  });
});
