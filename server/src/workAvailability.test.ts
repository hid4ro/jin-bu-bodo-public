// 作業可能性判定の回帰テスト（item 178 実装ステップ3、
// subtask 872、2026-11-21、813の設計）。
//
// 固定する条件：
// - サブタスクの4分類（startable／future／blocked／done）は
//   構造化フィールドだけから決まる：done、waiting_role、
//   people（本人を含むか）、親案件の status（結果待ち）、
//   est_start_at／start_at と現在時刻の前後。
// - 分類の優先順は done → blocked → future → startable。
// - 案件単位の集計：has_startable（着手可能が1件以上）と
//   only_future（未完了が未来予定だけ＝今すぐのキュー対象では
//   ない）。
// - 分類は順位・ステータスを一切変えない（判定の提供だけ）。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

// listSummary の判定基準時刻（閲覧者の now_local）。
const NOW_LOCAL = "2026-11-21T17:00:00";

async function makeHarness() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "work-availability-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return { ctx, rawDb };
}

async function summaryItem(ctx: Ctx, id: number) {
  const summary = await Actions.listSummary.handler(ctx, {
    now_local: NOW_LOCAL,
    now_ms: 1795249200000,
    today_start_local: "2026-11-21T00:00:00",
    today_end_local: "2026-11-21T23:59:59",
    report_seen_ms: 0,
  });
  return summary.items.find((i) => i.id === id)!;
}

async function createPlainItem(ctx: Ctx, title: string) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
  });
  return id;
}

function availabilityOf(
  item: Awaited<ReturnType<typeof summaryItem>>,
  subtaskId: number,
) {
  return item.work_availability.subtasks.find((s) => s.id === subtaskId)!;
}

describe("サブタスクの4分類", () => {
  test("担当が作業者で予定が無ければ startable、完了は done", async () => {
    const { ctx } = await makeHarness();
    const id = await createPlainItem(ctx, "通常の案件");
    const { id: openId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "いま着手できる作業",
      people: "Muse サブエージェント 1",
    });
    const { id: doneId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "終わった作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, { id: doneId, done: true });

    const s = await summaryItem(ctx, id);
    expect(availabilityOf(s, openId)).toEqual({
      id: openId,
      category: "startable",
      reason: "ready",
    });
    expect(availabilityOf(s, doneId)).toEqual({
      id: doneId,
      category: "done",
      reason: "done",
    });
    expect(s.work_availability.has_startable).toBe(true);
    expect(s.work_availability.only_future).toBe(false);
    expect(s.work_availability.startable_count).toBe(1);
    expect(s.work_availability.done_count).toBe(1);
  });

  test("開始予定が未来なら future、過去なら startable", async () => {
    const { ctx } = await makeHarness();
    const id = await createPlainItem(ctx, "予定の案件");
    const { id: futureId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "来月やる作業",
      people: "Muse サブエージェント 1",
      est_start_at: "2026-12-01T09:00:00",
    });
    const { id: pastId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "予定日を過ぎた作業",
      people: "Muse サブエージェント 1",
      est_start_at: "2026-11-20T09:00:00",
    });

    const s = await summaryItem(ctx, id);
    expect(availabilityOf(s, futureId)).toEqual({
      id: futureId,
      category: "future",
      reason: "future_est_start",
    });
    expect(availabilityOf(s, pastId).category).toBe("startable");
    expect(s.work_availability.future_count).toBe(1);
    expect(s.work_availability.has_startable).toBe(true);
    expect(s.work_availability.only_future).toBe(false);
  });

  test("未来予定しか残っていない案件は only_future が立つ", async () => {
    const { ctx } = await makeHarness();
    const id = await createPlainItem(ctx, "未来予定だけの案件");
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "12月にやる作業",
      people: "Muse サブエージェント 1",
      est_start_at: "2026-12-01T09:00:00",
    });
    const { id: doneId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "終わった作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, { id: doneId, done: true });

    const s = await summaryItem(ctx, id);
    expect(s.work_availability.has_startable).toBe(false);
    expect(s.work_availability.only_future).toBe(true);
    expect(s.work_availability.open_count).toBe(1);
    expect(s.work_availability.future_count).toBe(1);
  });

  test("本人の担当と confirmation は blocked（未来予定でも blocked が優先）", async () => {
    const { ctx } = await makeHarness();
    const id = await createPlainItem(ctx, "本人が要る案件");
    const { id: userId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "本人がやる作業",
      people: "オーナー",
    });
    const { id: userFutureId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "未来の本人の作業",
      people: "オーナー",
      est_start_at: "2026-12-01T09:00:00",
    });
    const { id: confId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認タスク",
      people: "オーナー",
      waiting_role: "confirmation",
    });

    const s = await summaryItem(ctx, id);
    expect(availabilityOf(s, userId)).toEqual({
      id: userId,
      category: "blocked",
      reason: "user_assignee",
    });
    expect(availabilityOf(s, userFutureId).category).toBe("blocked");
    expect(availabilityOf(s, confId)).toEqual({
      id: confId,
      category: "blocked",
      reason: "confirmation_role",
    });
    expect(s.work_availability.blocked_count).toBe(3);
    expect(s.work_availability.only_future).toBe(false);
  });

  test("結果待ちの案件では通常作業は blocked、parallel は startable", async () => {
    const { ctx } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "結果待ちの案件",
      status: "結果待ち",
    });
    const { id: normalId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "結果が要る作業",
      people: "Muse サブエージェント 1",
    });
    const { id: parallelId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "結果なしで進められる作業",
      people: "Muse サブエージェント 1",
      waiting_role: "parallel",
    });

    const s = await summaryItem(ctx, id);
    expect(availabilityOf(s, normalId)).toEqual({
      id: normalId,
      category: "blocked",
      reason: "item_result_waiting",
    });
    expect(availabilityOf(s, parallelId).category).toBe("startable");
  });

  test("対応待ちの案件でも、回答なしで進められる作業は startable のまま", async () => {
    const { ctx } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "対応待ちの案件",
      status: "対応待ち",
    });
    const { id: workId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "裏で進められる作業",
      people: "Muse サブエージェント 1",
    });

    const s = await summaryItem(ctx, id);
    expect(availabilityOf(s, workId).category).toBe("startable");
    expect(s.work_availability.has_startable).toBe(true);
  });

  test("開始済みの作業は startable（already_started）", async () => {
    const { ctx } = await makeHarness();
    const id = await createPlainItem(ctx, "作業中の案件");
    const { id: startedId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "着手済みの作業",
      people: "Muse サブエージェント 1",
      start_at: "2026-11-21T09:00:00",
    });

    const s = await summaryItem(ctx, id);
    expect(availabilityOf(s, startedId)).toEqual({
      id: startedId,
      category: "startable",
      reason: "already_started",
    });
  });
});

describe("ペイロードと不変条件", () => {
  test("listItems にも同じ判定が載り、順位・ステータスは変わらない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createPlainItem(ctx, "未来だけの案件（listItems）");
    // listItems はサーバーの現在時刻で判定するため、実時刻より
    // 確実に未来の日付を使う。
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "来年やる作業",
      people: "Muse サブエージェント 1",
      est_start_at: "2027-01-01T09:00:00",
    });
    const [before] = await rawDb
      .select({ rank: schema.items.rank, status: schema.items.status })
      .from(schema.items)
      .where(eq(schema.items.id, id));

    const { items } = await Actions.listItems.handler(ctx, {});
    const item = items.find((i) => i.id === id)!;
    expect(item.work_availability.only_future).toBe(true);
    expect(item.work_availability.has_startable).toBe(false);

    const [after] = await rawDb
      .select({ rank: schema.items.rank, status: schema.items.status })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    expect(after).toEqual(before);
  });

  test("サブタスクが無い案件は全カウント0で only_future は立たない", async () => {
    const { ctx } = await makeHarness();
    const id = await createPlainItem(ctx, "空の案件");
    const s = await summaryItem(ctx, id);
    expect(s.work_availability).toEqual({
      has_startable: false,
      only_future: false,
      open_count: 0,
      startable_count: 0,
      future_count: 0,
      blocked_count: 0,
      done_count: 0,
      subtasks: [],
    });
  });
});

describe("第4回再審査 中3: 「次に着手」の印と「次」のタスク名が食い違わない", () => {
  test("先頭が blocked で2番目が startable なら、next_title は先頭、next_startable_title は2番目", async () => {
    const { ctx } = await makeHarness();
    const id = await createPlainItem(ctx, "本人が先頭の案件");
    const { id: blockedId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "本人がやる作業",
      people: "オーナー",
    });
    const { id: startableId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "進められる作業",
      people: "Muse サブエージェント 1",
    });

    const s = await summaryItem(ctx, id);
    expect(availabilityOf(s, blockedId).category).toBe("blocked");
    expect(availabilityOf(s, startableId).category).toBe("startable");
    expect(s.work_availability.has_startable).toBe(true);
    // 「次に着手」の印は has_startable が根拠だが、next_title は未開始
    // の先頭（blocked）を取るため、印と「次」のタスク名が食い違う。
    // 印を出す行では next_startable_title（startable の先頭）を使う。
    expect(s.next_title).toBe("本人がやる作業");
    expect(s.next_startable_title).toBe("進められる作業");
  });
});

describe("第5回向け指摘4: 中断中（開始済み）しかない案件は「次に着手」の対象にならない", () => {
  test("開始済みの先頭と ready の2番目では、next_startable_title は ready を取る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createPlainItem(ctx, "開始済みが先頭の案件");
    await rawDb.insert(schema.subtasks).values({
      itemId: id,
      title: "中断中の作業",
      people: "Muse サブエージェント 1",
      startAt: "2026-11-21T10:00:00",
      pausedAt: "2026-11-21T11:00:00",
    });
    const { id: readyId } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "進められる作業",
      people: "Muse サブエージェント 1",
    });

    const s = await summaryItem(ctx, id);
    const started = s.work_availability.subtasks.find(
      (x) => x.reason === "paused",
    );
    expect(started).toBeDefined();
    expect(availabilityOf(s, readyId).reason).toBe("ready");
    // 「次に着手」の候補選びは reason === "ready" を使う：開始済み
    // （中断中）は候補にせず、ready のタイトルを出す。
    expect(s.next_startable_title).toBe("進められる作業");
  });

  test("開始済みしかない案件では next_startable_title は null", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createPlainItem(ctx, "開始済みだけの案件");
    await rawDb.insert(schema.subtasks).values({
      itemId: id,
      title: "中断中の作業",
      people: "Muse サブエージェント 1",
      startAt: "2026-11-21T10:00:00",
      pausedAt: "2026-11-21T11:00:00",
    });

    const s = await summaryItem(ctx, id);
    // 第5回再審査 中2：中断中は paused として分類し、着手可能に
    // 数えない（has_startable も立たない）。
    expect(s.work_availability.subtasks[0]!.reason).toBe("paused");
    expect(s.work_availability.subtasks[0]!.category).toBe("blocked");
    expect(s.work_availability.has_startable).toBe(false);
    expect(s.next_startable_title).toBeNull();
  });
});
