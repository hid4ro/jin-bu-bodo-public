// sub 2016（item 69）：キュー行のプログレスバーの回帰テスト。
// 当初（2026-11-30 本人決定）は「作業中サブタスクの記録済み進捗
// だけを出す。完了率バーは廃止」だったが、subtask 2328
// （2026-12-05 本人指示「どのタスクでも進捗状況を何らかで推定
// してプログレスバー出してほしい」、設計・実装は Codex先生）で
// 仕様を置き換えた：バーは代表サブタスク自身の subtaskProgress
// （記録優先・無ければ着手・実働からの目安）を出す。
// 本ファイルは次の観点を固定する：
// - バーの進捗値が、作業中タイルの進捗表示（同じ subtaskProgress）
//   と同じ物差し・同じ値になること（独自計算でないことの固定）
// - 複数の作業中サブタスクがある行の描画で、最も遅く開始した
//   1件の進捗がバーになること（描画レベルの固定）
// - 件数方式の作業中サブタスクでは、そのサブタスクの done/total
//   がバーになり、案件全体の完了件数比にはならないこと
// - 代表が未記録でも、他の作業中サブタスクの進捗で代用せず、
//   代表自身の目安が出ること
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { describe, expect, test } from "bun:test";
import {
  QueueRow,
  queueRowProgress,
  queueRowPropsEqual,
  subtaskProgress,
  type LiveSub,
  type SummaryItem,
} from "./App";

const NOW = new Date("2026-12-01T03:30:00+09:00");

// queueRowC1_1904.test.ts と同じ fixture の形。
function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 77,
    category: "UI改修",
    title: "進捗ボード UI改善",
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
    rank: 3,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: "次の手順を書く",
    next_title: "次のサブタスク名",
    next_startable_title: null,
    report: null,
    report_updated_at: null,
    people: "はなちゃん",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-12-01T03:20:00",
    content_updated_at: "2026-12-01T03:20:00",
    subtasks: [],
    files: [],
    subtask_count: 2,
    subtask_done_count: 1,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
  };
  return { ...item, ...overrides } as unknown as SummaryItem;
}

function workingSub(overrides: object = {}): LiveSub {
  return {
    id: 11,
    title: "作業中のサブタスク",
    people: "はなちゃん",
    start_at: "2026-12-01T03:00:00+09:00",
    progress_pct: 40,
    progress_done_count: null,
    progress_total_count: null,
    done: false,
    paused_at: null,
    content_updated_at: "2026-12-01T03:20:00+09:00",
    updated_at: "2026-12-01T03:20:00+09:00",
    ...overrides,
  } as unknown as LiveSub;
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

describe("sub 2016（2328 で置き換え）：キュー行バーの進捗値はタイル側と同じ subtaskProgress", () => {
  // 単一の作業中サブタスクについて、キューのバー値（queueRowProgress）
  // とタイルの進捗値（subtaskProgress）が全ての記録形で一致する
  // ことを固定する。開始 03:00・NOW 03:30 で実働は30分。
  const shapes: Array<{
    name: string;
    sub: object;
    expected: { pct: number; estimated: boolean };
  }> = [
    {
      name: "progress_pct 記録あり",
      sub: { progress_pct: 40 },
      expected: { pct: 40, estimated: false },
    },
    {
      name: "progress_pct 0（記録済みの0）",
      sub: { progress_pct: 0 },
      expected: { pct: 0, estimated: false },
    },
    {
      name: "progress_pct 100超は未完了の間99まで",
      sub: { progress_pct: 150 },
      expected: { pct: 99, estimated: false },
    },
    {
      name: "進捗未記録は着手済みの目安 5%",
      sub: { progress_pct: null },
      expected: { pct: 5, estimated: true },
    },
    {
      name: "件数方式は done/total",
      sub: { progress_pct: null, progress_done_count: 3, progress_total_count: 4 },
      expected: { pct: 75, estimated: false },
    },
    {
      name: "件数方式で総数未確定なら目安へ落ちる",
      sub: { progress_pct: null, progress_done_count: 1, progress_total_count: null },
      expected: { pct: 5, estimated: true },
    },
    {
      name: "件数方式で done が total 超は未完了の間99まで",
      sub: { progress_pct: null, progress_done_count: 5, progress_total_count: 4 },
      expected: { pct: 99, estimated: false },
    },
    {
      name: "件数方式で done が負なら 0（1904 の負数ガード）",
      sub: { progress_pct: null, progress_done_count: -2, progress_total_count: 4 },
      expected: { pct: 0, estimated: false },
    },
  ];
  for (const { name, sub, expected } of shapes) {
    test(name, () => {
      const live = workingSub(sub);
      const queue = queueRowProgress(
        makeItem({ live_subtasks: [live] }),
        NOW,
      );
      const tile = subtaskProgress(
        live as unknown as Parameters<typeof subtaskProgress>[0],
        NOW,
      );
      expect(queue?.pct).toBe(expected.pct);
      expect(queue?.estimated).toBe(expected.estimated);
      expect(tile).toEqual(expected);
      expect(queue?.pct).toBe(tile.pct);
      expect(queue?.estimated).toBe(tile.estimated);
    });
  }
});

describe("sub 2016：畳んだキュー行のバー描画", () => {
  test("複数作業中なら最も遅く開始した1件の進捗がバーになる", () => {
    const html = renderQueueRow(
      makeItem({
        live_subtasks: [
          workingSub({
            id: 11,
            start_at: "2026-12-01T03:00:00+09:00",
            progress_pct: 20,
          }),
          workingSub({
            id: 12,
            start_at: "2026-12-01T03:10:00+09:00",
            progress_pct: 60,
          }),
        ],
      }),
    );
    expect(html).toContain('aria-label="作業中のサブタスクの進捗 60%"');
    expect(html).toContain("width:60%");
    expect(html).not.toContain('aria-label="作業中のサブタスクの進捗 20%"');
  });

  test("件数方式の作業中サブタスクはその done/total がバーになる（案件全体の完了比ではない）", () => {
    // 案件全体は subtask_done_count/subtask_count = 1/2（50%）。
    // バーは作業中サブタスクの 3/4（75%）でなければならない。
    const html = renderQueueRow(
      makeItem({
        live_subtasks: [
          workingSub({
            progress_pct: null,
            progress_done_count: 3,
            progress_total_count: 4,
          }),
        ],
      }),
    );
    expect(html).toContain('aria-label="作業中のサブタスクの進捗 75%"');
    expect(html).toContain("width:75%");
  });

  test("主（最も遅く開始）が未記録なら、他の作業中の進捗で代用せず主自身の目安が出る", () => {
    const html = renderQueueRow(
      makeItem({
        live_subtasks: [
          workingSub({
            id: 11,
            start_at: "2026-12-01T03:00:00+09:00",
            progress_pct: 20,
          }),
          workingSub({
            id: 12,
            start_at: "2026-12-01T03:10:00+09:00",
            progress_pct: null,
          }),
        ],
      }),
    );
    expect(html).toContain('aria-label="作業中のサブタスクの進捗 5%（目安）"');
    expect(html).not.toContain('aria-label="作業中のサブタスクの進捗 20%"');
  });
});

// sub 2328 のあいすたんレビュー裏取り（2026-12-05）で追加した固定。
// レビュー指摘【高】：作業中が無い行の代表が完了済みになると、
// 未完了が残っていてもバーが100%満タンに見える事故があり得る。
// 実コードでは subtasksInOrder が完了済みを後ろへ送るため現行の
// 並びでも起きないが、queueRowProgress 自体でも未完了を優先して
// 代表を選ぶことをここで固定する（前提を並び順だけに依存させない）。
describe("sub 2328 レビュー裏取り：キュー行の代表は完了済みを避ける", () => {
  function detailSub(overrides: object = {}) {
    return {
      ...workingSub(),
      done: false,
      sort_order: null,
      end_at: null,
      ...overrides,
    } as unknown as SummaryItem["subtasks"][number];
  }

  test("完了済みが配列の先頭（sort_order も最小）でも、代表は未完了で100%にならない", () => {
    const doneSub = detailSub({
      id: 1,
      title: "完了済みサブタスク",
      done: true,
      sort_order: 0,
      start_at: "2026-12-01T01:00:00+09:00",
      end_at: "2026-12-01T02:00:00+09:00",
      progress_pct: null,
    });
    const openSub = detailSub({
      id: 2,
      title: "未完了サブタスク",
      done: false,
      sort_order: 1,
      start_at: null,
      progress_pct: 30,
    });
    const progress = queueRowProgress(
      makeItem({ live_subtasks: [], subtasks: [doneSub, openSub] }),
      NOW,
    );
    expect(progress?.pct).toBe(30);
    expect(progress?.estimated).toBe(false);
    expect(progress?.label).toContain("未完了サブタスク");
  });

  test("開始時刻が解釈できない作業中は代表にならず、解釈できる方が代表になる", () => {
    // latestStartedLiveSub は解釈できない start_at を -Infinity
    // として扱う（あいすたんチェックリストの固定）。
    const progress = queueRowProgress(
      makeItem({
        live_subtasks: [
          workingSub({
            id: 5,
            start_at: "解釈できない日時",
            progress_pct: 90,
          }),
          workingSub({
            id: 6,
            start_at: "2026-12-01T03:10:00+09:00",
            progress_pct: 30,
          }),
        ],
      }),
      NOW,
    );
    expect(progress?.pct).toBe(30);
  });
});

// レビュー指摘【高】：キュー行の再描画間引き（queueRowPropsEqual）が
// 「同一分内は再計算スキップ」だと、短い見積もりで同一分内に目安が
// 大きく伸びてもキュー行だけ古い幅のまま固まるのではないか。
// 実コードは同一分内でも queueRowProgress の pct 変化自体を比較して
// 再描画するため穴は無い。その前提をここで固定する。あわせて、
// 順位なし行はバー自体を描画しない（QueueRowProgressBar は
// shownRank != null の時だけ）ため、順位なし行の同一分内の
// スキップが表示と矛盾しないことも固定する。
describe("sub 2328 レビュー裏取り：queueRowPropsEqual は同一分内でも pct 変化に追従する", () => {
  const onToggle = () => {};
  const onEdit = () => {};
  type RowProps = Parameters<typeof queueRowPropsEqual>[0];
  function rowProps(
    item: SummaryItem,
    now: Date,
    overrides: object = {},
  ): RowProps {
    return {
      item,
      now,
      expanded: false,
      onToggle,
      onEdit,
      ...overrides,
    } as unknown as RowProps;
  }

  // est_minutes=1 の作業中サブタスク：03:00 開始で、03:00:10 なら
  // 実働10秒→目安17%、03:00:50 なら実働50秒→目安79%（上限）。
  function fastEstimateItem(rank: number | null = 3): SummaryItem {
    return makeItem({
      rank,
      live_subtasks: [
        workingSub({
          progress_pct: null,
          est_minutes: 1,
          start_at: "2026-12-01T03:00:00+09:00",
          worked_seconds: 0,
          active_since: null,
          paused_at: null,
        } as object),
      ],
    });
  }

  test("同一分内でも目安 pct が変われば再描画する（equal にならない）", () => {
    const item = fastEstimateItem();
    const a = rowProps(item, new Date("2026-12-01T03:00:10+09:00"));
    const b = rowProps(item, new Date("2026-12-01T03:00:50+09:00"));
    expect(queueRowProgress(item, a.now)?.pct).toBe(17);
    expect(queueRowProgress(item, b.now)?.pct).toBe(79);
    expect(queueRowPropsEqual(a, b)).toBe(false);
  });

  test("同一分内で pct が変わらなければ再描画しない", () => {
    const item = makeItem({
      live_subtasks: [workingSub({ progress_pct: 40 })],
    });
    const a = rowProps(item, new Date("2026-12-01T03:00:10+09:00"));
    const b = rowProps(item, new Date("2026-12-01T03:00:50+09:00"));
    expect(queueRowPropsEqual(a, b)).toBe(true);
  });

  test("分の境界を跨いだら pct が同じでも再描画する", () => {
    const item = makeItem({
      live_subtasks: [workingSub({ progress_pct: 40 })],
    });
    const a = rowProps(item, new Date("2026-12-01T03:00:50+09:00"));
    const b = rowProps(item, new Date("2026-12-01T03:01:05+09:00"));
    expect(queueRowPropsEqual(a, b)).toBe(false);
  });

  test("展開中の行は同一分内でも常時再描画する（詳細と進捗を揃える）", () => {
    const item = makeItem({
      live_subtasks: [workingSub({ progress_pct: 40 })],
    });
    const a = rowProps(item, new Date("2026-12-01T03:00:10+09:00"), {
      expanded: true,
    });
    const b = rowProps(item, new Date("2026-12-01T03:00:50+09:00"), {
      expanded: true,
    });
    expect(queueRowPropsEqual(a, b)).toBe(false);
  });

  test("順位なし行は同一分内の pct 変化でも再描画しない（バー自体を出さない行のため）", () => {
    const item = fastEstimateItem(null);
    const a = rowProps(item, new Date("2026-12-01T03:00:10+09:00"));
    const b = rowProps(item, new Date("2026-12-01T03:00:50+09:00"));
    expect(queueRowPropsEqual(a, b)).toBe(true);
  });
});
