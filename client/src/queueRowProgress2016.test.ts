import { queueProgressNote, signalState, StepRing } from "./inbox/BoardProgress";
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


const started = Date.parse("2026-12-01T03:00:00+09:00");
const progress: NonNullable<LiveSub["board_progress"]> = {
  stage: "working", last_signal_at: started, suspend_reason: null, est_source: null,
  waiting_for_you: false, waiting_at: null, steps: [], events: [], count: null,
};

test("queue shows 21 item dots and no percentage even when all work used to read 5%", () => {
  const sub = workingSub({ progress_pct: 5, board_progress: progress });
  const html = renderQueueRow(makeItem({ live_subtasks: [sub] }));
  expect(html).not.toContain("5%");
  expect(html).toContain("作業中のサブタスク");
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
  expect(queueProgressNote({ ...row, people: "ひろむ" }, afterThreeHours, false)).toBe("あなたの番");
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
