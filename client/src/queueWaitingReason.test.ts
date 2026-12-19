import { describe, expect, test } from "bun:test";
import { queueWaitingReason } from "./queueWaitingReason";

const sub = (over: Record<string, unknown> = {}) => ({
  id: 1,
  title: "先頭の作業",
  done: 0,
  est_start_at: null,
  start_at: null,
  suspend_reason: null,
  ...over,
});
const item = (over: Record<string, unknown> = {}) => ({
  status: null,
  rank: 2,
  queue_excluded: false,
  rank_restore_pending: false,
  permanent_mission: null,
  live_subtasks: [],
  work_availability: {
    open_count: 1,
    subtasks: [{ id: 1, category: "blocked", reason: "paused" }],
  },
  subtasks: [sub()],
  ...over,
});

describe("queueWaitingReason (sub 3458)", () => {
  test("paused は理由つきで出る", () => {
    expect(
      queueWaitingReason(
        item({ subtasks: [sub({ suspend_reason: "メイン判断待ち" })] }) as never,
      ),
    ).toBe("待ち：一時停止中「先頭の作業」（メイン判断待ち）");
  });
  test("本人確認・本人実施・未来日付を区別する", () => {
    const wa = (reason: string) => ({
      open_count: 1,
      subtasks: [{ id: 1, category: "blocked", reason }],
    });
    expect(queueWaitingReason(item({ work_availability: wa("confirmation_role") }) as never))
      .toContain("オーナーの確認");
    expect(queueWaitingReason(item({ work_availability: wa("user_assignee") }) as never))
      .toContain("オーナーの実施");
    expect(
      queueWaitingReason(
        item({
          work_availability: wa("future_est_start"),
          subtasks: [sub({ est_start_at: "2026-12-15T04:30:00" })],
        }) as never,
      ),
    ).toBe("待ち：開始予定 2026-12-15 04:30「先頭の作業」");
  });
  test("ready は順番待ち、作業中と完了は出さない", () => {
    expect(
      queueWaitingReason(
        item({
          work_availability: {
            open_count: 1,
            subtasks: [{ id: 1, category: "startable", reason: "ready" }],
          },
        }) as never,
      ),
    ).toBe("着手できるけど順番待ち");
    expect(queueWaitingReason(item({ live_subtasks: [{}] }) as never)).toBeNull();
    expect(queueWaitingReason(item({ status: "完了" }) as never)).toBeNull();
  });
  test("対応待ち・未完了なし・常設ミッション", () => {
    expect(queueWaitingReason(item({ status: "対応待ち" }) as never))
      .toBe("待ち：オーナーの確認・回答");
    expect(queueWaitingReason(item({ subtasks: [sub({ done: 1 })] }) as never))
      .toBe("待ち：未完了サブタスクなし");
    expect(
      queueWaitingReason(
        item({ subtasks: [], permanent_mission: { remaining_count: 10 } }) as never,
      ),
    ).toContain("常設ミッション");
  });
});

describe("sub 3458 配線（App.tsx）", () => {
  test("待ち理由表示・飛ばす・確認付き削除が配線され、確認は閉じたら戻る", async () => {
    const src = await Bun.file(new URL("./App.tsx", import.meta.url)).text();
    expect(src).toContain("queueWaitingReason(it)");
    expect(src).toContain('label="飛ばす（末尾へ回す）"');
    expect(src).toContain('label="本当に削除する"');
    expect(src).toContain("api.deleteItem({ id })");
    // シートを閉じたら削除確認をリセットする
    const closeIdx = src.indexOf("setConfirmDelete(false);");
    expect(closeIdx).toBeGreaterThan(0);
    expect(src.slice(closeIdx - 200, closeIdx)).toContain("setOpsOpen(false)");
  });
  test("本命の「次にやる」行（NowTab）にも理由・飛ばす・確認付き削除が出る", async () => {
    const app = await Bun.file(new URL("./App.tsx", import.meta.url)).text();
    const now = await Bun.file(new URL("./inbox/NowTab.tsx", import.meta.url)).text();
    expect(app).toContain("waitingReason:");
    expect(app).toContain("onDelete={demoMode ? undefined : deleteNowItem}");
    expect(now).toContain("row.waitingReason ?? row.status");
    expect(now).toContain("飛ばす（末尾へ回す）");
    expect(now).toContain("本当に削除する（案件とサブタスクが消えます）");
    expect(now).toContain("setConfirmDelete(undefined)");
  });
});
