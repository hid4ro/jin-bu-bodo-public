import { ActivityDots, ProgressDetail, queueProgressNote, signalState, StageDots, StepRing, TodayPanel } from "./inbox/BoardProgress";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { expect, test } from "bun:test";
import {
  QueueRow,
  queueRowPropsEqual,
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
    people: "Muse サブエージェント 1",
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
    people: "Muse サブエージェント 1",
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


const started = Date.parse("2026-12-01T03:00:00+09:00");
const progress: NonNullable<LiveSub["board_progress"]> = {
  stage: "working", last_signal_at: started, suspend_reason: null, est_source: null,
  waiting_for_you: false, waiting_at: null, steps: [], events: [], count: null,
};

test("queue shows 21 item dots and no percentage even when all work used to read 5%", () => {
  const sub = workingSub({ progress_pct: 5, board_progress: progress });
  const html = renderQueueRow(makeItem({ live_subtasks: [sub] }));
  expect(html).not.toContain("5%");
  expect(html).not.toContain("作業中のサブタスク");
  expect(html).toContain("1/2件 完了");
  expect(html.match(/data-dot=/g)).toHaveLength(21);
});

test("signal boundaries and exceptions follow §3", () => {
  const row = workingSub({ board_progress: progress });
  expect(signalState(row, new Date(started + 15 * 60_000 - 1))).toBe("live");
  expect(signalState(row, new Date(started + 15 * 60_000))).toBe("quiet");
  const afterThreeHours = new Date(started + 180 * 60_000);
  expect(signalState(row, afterThreeHours)).toBe("stale");
  expect(signalState({ ...row, paused_at: "2026-12-01T03:15:00" }, afterThreeHours)).toBe("paused");
  expect(signalState({ ...row, board_progress: { ...progress, stage: "review", waiting_for_you: true } }, afterThreeHours)).toBe("waiting");
  expect(queueProgressNote({ ...row, is_returned: true }, afterThreeHours, true)).toBe("差し戻し");
  expect(queueProgressNote({ ...row, people: "オーナー" }, afterThreeHours, false)).toBe("あなたの番");
});

test("24-dot ring uses recorded hands or the stage", () => {
  const render = (stage: NonNullable<LiveSub["board_progress"]>["stage"]) =>
    renderToStaticMarkup(createElement(StepRing, { progress: { ...progress, stage }, avatar: "顔" }));
  for (const [index, stage] of (["todo", "working", "artifact", "review", "done"] as const).entries()) {
    const html = render(stage);
    expect(html.match(/<circle/g)).toHaveLength(24);
    expect(html.match(/data-dot="on"/g)).toHaveLength(Math.round(24 * (index + 1) / 5) - 1);
    expect(html).toContain(`${index + 1}/5`);
  }
  const hands = renderToStaticMarkup(createElement(StepRing, {
    progress: { ...progress, count: { done: 2, total: 5, unit: "手" } }, avatar: "顔",
  }));
  expect(hands.match(/data-dot="on"/g)).toHaveLength(9);
  expect(hands).toContain("2/5");
});

test("queue skips unchanged polls within the same minute", () => {
  const item = makeItem({ live_subtasks: [workingSub({ board_progress: progress })] });
  const props = { item, now: NOW, expanded: false, onToggle: () => {}, onEdit: () => {} };
  expect(queueRowPropsEqual(props, { ...props, now: new Date(NOW.getTime() + 5_000) })).toBe(true);
});

test("queue chooses the latest valid start and keeps its own last signal", () => {
  const earlier = workingSub({ id: 1, title: "先の作業", board_progress: progress });
  const later = workingSub({
    id: 2, title: "後の作業", start_at: "2026-12-01T03:15:00+09:00",
    board_progress: { ...progress, last_signal_at: NOW.getTime() - 120_000 },
  });
  const invalid = workingSub({ id: 3, title: "無効な開始", start_at: "invalid" });
  const html = renderQueueRow(makeItem({ next_title: null, next_step: null, live_subtasks: [earlier, invalid, later] }));
  expect(html).not.toContain("後の作業");
  expect(html).toContain("2分前");
  expect(html).not.toContain("先の作業");
  expect(html).not.toContain("無効な開始");
});

test("queue omits faces and assignment counts when several people are working", () => {
  const live_subtasks = [
    workingSub({ id: 1, people: "Muse サブエージェント 1" }),
    workingSub({ id: 2, people: null }),
    workingSub({ id: 3, people: "Muse" }),
    workingSub({ id: 4, people: "オーナー" }),
  ];
  const html = renderQueueRow(makeItem({ live_subtasks }));
  expect(html).not.toContain("作業中の担当");
  expect(html).not.toContain("hdot-queue-cue");
});

test("queue recomputes when a signal changes during the same clock minute", () => {
  const now = new Date(NOW.getTime() - 20_000);
  const sub = workingSub({ board_progress: { ...progress, last_signal_at: NOW.getTime() - 15 * 60_000 - 30_000 } });
  expect(signalState(sub, now)).toBe("quiet");
  const before = new Date(now.getTime() - 20_000);
  expect(signalState(sub, before)).toBe("live");
  const item = makeItem({ live_subtasks: [sub] });
  const props = { item, now: before, expanded: false, onToggle: () => {}, onEdit: () => {} };
  expect(queueRowPropsEqual(props, { ...props, now })).toBe(false);
  expect(queueRowPropsEqual({ ...props, expanded: true }, { ...props, expanded: true, now })).toBe(false);
});

test("queue note gives stale, waiting and over-estimate priority over the next hand", () => {
  const row = workingSub({
    board_progress: {
      ...progress, steps: [{ id: 1, ord: 1, title: "最初の手", done_at: null, added_after_start: false }],
    },
  });
  expect(queueProgressNote(row, NOW, false)).toBe("次：最初の手");
  expect(queueProgressNote(row, NOW, true)).toBe("目安超え");
  expect(queueProgressNote(row, new Date(started + 180 * 60_000), true)).toBe("止まってる？ 3時間 動きなし");
  expect(queueProgressNote({ ...row, board_progress: { ...row.board_progress!, stage: "review", waiting_for_you: true } }, NOW, true)).toBe("オーナー待ち");
  expect(queueProgressNote({ ...row, paused_at: "2026-12-01T03:15", board_progress: { ...row.board_progress!, suspend_reason: "回答待ち" } }, NOW, false)).toBe("中断：回答待ち");
});


test("today fills 15-minute cells in 24 hour columns and marks just the latest cell", () => {
  const start_at = Date.parse("2026-12-01T04:00:00+09:00");
  const html = renderToStaticMarkup(createElement(TodayPanel, {
    today: { start_at, hands: [start_at, start_at + 60_000, start_at + 65 * 60_000], done: 1 },
    now: new Date(start_at + 90 * 60_000),
  }));
  expect(html.match(/data-dot=/g)).toHaveLength(96);
  expect(html.match(/data-dot="on"/g)).toHaveLength(1);
  expect(html.match(/data-dot="current"/g)).toHaveLength(1);
  expect(html).toContain('data-dot="current" style="--dot-order:4;grid-column:2;grid-row:1"');
});

test("a skipped artifact stage is filled with no timestamp on the way to review", () => {
  const html = renderToStaticMarkup(createElement(StageDots, {
    progress: {
      ...progress, stage: "review",
      events: [
        { id: 1, kind: "started", at_ms: started, actor: null, detail: null },
        { id: 2, kind: "waiting_created", at_ms: started + 600_000, actor: null, detail: null },
      ],
    },
  }));
  expect(html).toContain("<span>成果物あり</span><time>なし</time>");
  expect(html).toContain("<span>確認待ち</span><time>03:10</time>");
  expect(html.match(/data-dot="on"/g)).toHaveLength(3);
});

test("detail activity shows 36 five-minute slots and highlights the newest event", () => {
  const html = renderToStaticMarkup(createElement(ActivityDots, {
    progress: {
      ...progress,
      events: [
        { id: 1, kind: "started", at_ms: started, actor: null, detail: null },
        { id: 2, kind: "artifact", at_ms: started + 600_000, actor: null, detail: null },
      ],
    },
    now: NOW,
  }));
  expect(html.match(/data-dot=/g)).toHaveLength(36);
  expect(html.match(/data-dot="current"/g)).toHaveLength(1);
  expect(html.match(/data-dot="single"/g)).toHaveLength(1);
});

test("detail retains estimate, pause reason, and the three stale-state actions", () => {
  const row = { ...workingSub({ board_progress: progress }), updated_at: "2026-12-01T03:20:00+09:00" };
  const props = { row, title: row.title, now: new Date(started + 180 * 60_000),
    workedMinutes: 35, estimate: 20, legacy: 40, write: async () => ({ ok: true }) };
  const stale = renderToStaticMarkup(createElement(ProgressDetail, props));
  expect(stale).toContain("止まってる？");
  expect(stale).toContain("3時間 動きなし");
  expect(stale).toContain("継続");
  expect(stale).toContain("中断");
  expect(stale).toContain("終了");
  expect(stale).toContain("目安超え");
  expect(stale).toContain("約<b>20</b>分");
  const paused = renderToStaticMarkup(createElement(ProgressDetail, {
    ...props, row: { ...row, paused_at: "2026-12-01T03:15:00", board_progress: { ...progress, suspend_reason: "入力待ち" } },
  }));
  expect(paused).toContain("中断：入力待ち");
  expect(paused).not.toContain("止まってる？");
});
