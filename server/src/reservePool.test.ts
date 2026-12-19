// 控えプールの統一取得アクションのテスト（item 139 subtask 1851、
// 2026-11-29、ドラフト sub1846_homework_sonoichi_draft_20261129.md
// の 2.1 / 2.3）。
//
// 固定する条件：
// - listReservePool は listHomework の行とその他欄の案件の和集合
//   を1回で返す（見張りの手順2.5と手順3.7aの単一読み化）。
// - 行の単位は「着手できる最小単位」：サブタスク、または未完了
//   サブタスク0件のその他案件は案件そのもの（subtask null、
//   needs_decomposition=true）。分解対象の行には分解材料
//   （item_status_note / item_next_step / item_report /
//   item_deadline / item_est_start_at）が載る。
// - 宿題でもありその他案件の子でもあるサブタスクは1行にまとま
//   り、由来タグが "both" になる（重複して2行にならない）。
// - is_candidate / candidate_count は listHomework と同じ意味
//   （宿題だけ）を保ち、同じ台帳での両者の candidate_count は
//   一致する。
// - その他欄の条件はクライアントの noRankOther と揃える：順位
//   なし・ステータスなし・個人の用事以外・締切か開始予定日のど
//   ちらかあり。順位あり・個人の用事・対応待ち・日付なしの案件
//   はその他側の行にならない。
// - プール内の並びは着手可能になった時刻（ready_at）の古い順。
//   時刻が同じなら作成順。ready_at が無い行（待機中・分解対
//   象の案件行）は後ろに置き、その中では作成順。
// - 完了したサブタスクは出ない。対応待ち・結果待ちの案件は
//   プールに入らない。
// - 読み取り専用：呼び出し前後で案件・サブタスクの行数は変わ
//   らない。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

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
    invocationId: "reserve-pool-test",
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

// 現在時刻からずらした Tokyo naive datetime 文字列。
function naiveOffset(hours: number): string {
  const d = new Date(Date.now() + hours * 3600_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}`;
}

async function createItem(
  ctx: Ctx,
  args: {
    category?: string;
    title?: string;
    status?: "対応待ち" | "結果待ち" | "完了" | null;
    deadline?: string;
    est_start_at?: string;
    status_note?: string;
    next_step?: string;
  } = {},
) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: args.category ?? "テスト",
    title: args.title ?? "控えプールテスト案件",
    status: args.status ?? null,
    deadline: args.deadline,
    est_start_at: args.est_start_at,
    status_note: args.status_note,
    next_step: args.next_step,
  });
  return id;
}

// createItem は順位を末尾に自動付与するため、その他欄・キュー外
// の条件にする案件は順位を外して置く（homework.test.ts と同じ
// やり方）。
async function unrank(
  rawDb: Awaited<ReturnType<typeof makeHarness>>["rawDb"],
  itemId: number,
) {
  await rawDb
    .update(schema.items)
    .set({ rank: null })
    .where(eq(schema.items.id, itemId));
}

describe("listReservePool", () => {
  test("宿題行とその他行の和集合を返し、件数と由来タグが付く", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 宿題候補（キュー外の ready な宿題）。
    const hwItem = await createItem(ctx, { title: "宿題の親" });
    await unrank(rawDb, hwItem);
    await Actions.createSubtask.handler(ctx, {
      item_id: hwItem,
      title: "着手できる宿題",
      is_homework: true,
    });
    // その他案件（締切あり・未完了サブタスク0件＝分解対象）。
    const otherItem = await createItem(ctx, {
      title: "その他案件",
      deadline: naiveOffset(24),
      status_note: "次の一手のメモ",
      next_step: "まず下書きを作る",
    });
    await unrank(rawDb, otherItem);
    await rawDb
      .update(schema.items)
      .set({ report: "ここまでの経緯" })
      .where(eq(schema.items.id, otherItem));
    // その他案件（開始予定あり・宿題でない未完了サブタスク付き）。
    const otherWithSub = await createItem(ctx, {
      title: "その他案件2",
      est_start_at: naiveOffset(-1),
    });
    await unrank(rawDb, otherWithSub);
    await Actions.createSubtask.handler(ctx, {
      item_id: otherWithSub,
      title: "その他の作業",
    });

    const pool = await Actions.listReservePool.handler(ctx, {});
    expect(pool.candidate_count).toBe(1);
    expect(pool.decomposition_count).toBe(1);
    expect(pool.entries.length).toBe(3);
    const hwRow = pool.entries.find((e) => e.item_id === hwItem)!;
    expect(hwRow.origin).toBe("homework");
    expect(hwRow.is_candidate).toBe(true);
    expect(hwRow.subtask).not.toBeNull();
    expect(hwRow.needs_decomposition).toBe(false);
    const decompRow = pool.entries.find((e) => e.item_id === otherItem)!;
    expect(decompRow.origin).toBe("other");
    expect(decompRow.subtask).toBeNull();
    expect(decompRow.availability).toBeNull();
    expect(decompRow.needs_decomposition).toBe(true);
    expect(decompRow.open_subtask_count).toBe(0);
    expect(decompRow.item_deadline).not.toBeNull();
    expect(decompRow.item_status_note).toBe("次の一手のメモ");
    expect(decompRow.item_next_step).toBe("まず下書きを作る");
    expect(decompRow.item_report).toBe("ここまでの経緯");
    const otherRow = pool.entries.find((e) => e.item_id === otherWithSub)!;
    expect(otherRow.origin).toBe("other");
    expect(otherRow.subtask).not.toBeNull();
    expect(otherRow.subtask!.title).toBe("その他の作業");
    expect(otherRow.is_candidate).toBe(false);
    expect(otherRow.open_subtask_count).toBe(1);
    expect(otherRow.needs_decomposition).toBe(false);
  });

  test("宿題でもあるその他案件の子は1行にまとまり由来が both になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx, {
      title: "両方の性質を持つ案件",
      deadline: naiveOffset(24),
    });
    await unrank(rawDb, itemId);
    await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "その他欄の宿題",
      is_homework: true,
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "その他の普通の作業",
    });

    const pool = await Actions.listReservePool.handler(ctx, {});
    // 宿題1行（both）＋普通の作業1行（other）の2行だけ。宿題
    // が2行に増えてはいけない。
    expect(pool.entries.length).toBe(2);
    const hwRow = pool.entries.find(
      (e) => e.subtask?.title === "その他欄の宿題",
    )!;
    expect(hwRow.origin).toBe("both");
    expect(hwRow.is_candidate).toBe(true);
    expect(hwRow.open_subtask_count).toBe(2);
    const otherRow = pool.entries.find(
      (e) => e.subtask?.title === "その他の普通の作業",
    )!;
    expect(otherRow.origin).toBe("other");
    expect(pool.candidate_count).toBe(1);
    expect(pool.decomposition_count).toBe(0);
  });

  test("キュー内の親の宿題は homework 行として残り候補には数えない", async () => {
    const { ctx } = await makeHarness();
    // createItem のまま（順位あり＝キュー内）。
    const itemId = await createItem(ctx, { title: "キュー内の親" });
    await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "キュー内の宿題",
      is_homework: true,
    });

    const pool = await Actions.listReservePool.handler(ctx, {});
    expect(pool.entries.length).toBe(1);
    expect(pool.entries[0]!.origin).toBe("homework");
    expect(pool.entries[0]!.is_candidate).toBe(false);
    expect(pool.candidate_count).toBe(0);
    expect(pool.decomposition_count).toBe(0);
  });

  test("その他欄の条件から外れる案件はその他側の行にならない", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 順位あり（締切ありでもキュー内なのでその他ではない）。
    const ranked = await createItem(ctx, {
      title: "順位あり",
      deadline: naiveOffset(24),
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: ranked,
      title: "順位ありの作業",
    });
    // 個人の用事カテゴリ（締切ありでもその他欄から除外）。
    const career = await createItem(ctx, {
      category: "個人の用事",
      title: "個人の用事の案件",
      deadline: naiveOffset(24),
    });
    await unrank(rawDb, career);
    // 対応待ち（締切ありでもプール外。createItem 経由で作る。
    // 直SQLで status だけを対応待ちにすると waiting_request_id
    // のトリガー制約に当たる）。
    const waiting = await createItem(ctx, {
      title: "対応待ち案件",
      status: "対応待ち",
      deadline: naiveOffset(24),
    });
    await unrank(rawDb, waiting);
    // 日付なしの順位なし案件（item 138 の表示例外だけでは
    // 構造化されたその他欄に入らない）。
    const dateless = await createItem(ctx, { title: "日付なし案件" });
    await unrank(rawDb, dateless);

    const pool = await Actions.listReservePool.handler(ctx, {});
    expect(pool.entries.length).toBe(0);
    expect(pool.candidate_count).toBe(0);
    expect(pool.decomposition_count).toBe(0);
  });

  test("プール内は ready_at の古い順で、無い行は後ろに来る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemA = await createItem(ctx, { title: "宿題A" });
    await unrank(rawDb, itemA);
    const older = await Actions.createSubtask.handler(ctx, {
      item_id: itemA,
      title: "古い宿題",
      is_homework: true,
    });
    const itemB = await createItem(ctx, { title: "宿題B" });
    await unrank(rawDb, itemB);
    const newer = await Actions.createSubtask.handler(ctx, {
      item_id: itemB,
      title: "新しい宿題",
      is_homework: true,
    });
    // ready_at の前後を人為的に入れ替えて、並びが作成順では
    // なく ready_at 順であることを固定する。
    await rawDb
      .update(schema.subtasks)
      .set({ homeworkReadyAt: naiveOffset(-5) })
      .where(eq(schema.subtasks.id, newer.id));
    await rawDb
      .update(schema.subtasks)
      .set({ homeworkReadyAt: naiveOffset(-1) })
      .where(eq(schema.subtasks.id, older.id));
    // 未来予定の宿題（ready_at なし）と分解対象の案件行
    // （ready_at なし）は後ろに来る。
    const itemC = await createItem(ctx, { title: "宿題C" });
    await unrank(rawDb, itemC);
    await Actions.createSubtask.handler(ctx, {
      item_id: itemC,
      title: "未来の宿題",
      is_homework: true,
      est_start_at: naiveOffset(5),
    });
    const decompItem = await createItem(ctx, {
      title: "分解対象",
      deadline: naiveOffset(24),
    });
    await unrank(rawDb, decompItem);

    const pool = await Actions.listReservePool.handler(ctx, {});
    expect(pool.entries.map((e) => e.subtask?.title ?? "(案件行)")).toEqual([
      "新しい宿題",
      "古い宿題",
      "未来の宿題",
      "(案件行)",
    ]);
    expect(pool.candidate_count).toBe(2);
    expect(pool.decomposition_count).toBe(1);
  });

  test("candidate_count は同じ台帳での listHomework と一致する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemA = await createItem(ctx, { title: "宿題A" });
    await unrank(rawDb, itemA);
    await Actions.createSubtask.handler(ctx, {
      item_id: itemA,
      title: "候補になる宿題",
      is_homework: true,
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: itemA,
      title: "確認待ちの宿題",
      is_homework: true,
      waiting_role: "confirmation",
    });
    const itemB = await createItem(ctx, {
      title: "両方の性質を持つ案件",
      deadline: naiveOffset(24),
    });
    await unrank(rawDb, itemB);
    await Actions.createSubtask.handler(ctx, {
      item_id: itemB,
      title: "その他欄の宿題",
      is_homework: true,
    });

    const hw = await Actions.listHomework.handler(ctx, {});
    const pool = await Actions.listReservePool.handler(ctx, {});
    expect(pool.candidate_count).toBe(hw.candidate_count);
    expect(pool.candidate_count).toBe(2);
    // 宿題行は listHomework と同じ顔ぶれ（タイトル集合で照合）。
    const hwTitles = new Set(hw.entries.map((e) => e.subtask.title));
    const poolHwTitles = new Set(
      pool.entries
        .filter((e) => e.origin === "homework" || e.origin === "both")
        .map((e) => e.subtask!.title),
    );
    expect(poolHwTitles).toEqual(hwTitles);
  });

  test("完了したサブタスクは出ず、呼び出しは行数を変えない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const itemId = await createItem(ctx, {
      title: "その他案件",
      deadline: naiveOffset(24),
    });
    await unrank(rawDb, itemId);
    const done = await Actions.createSubtask.handler(ctx, {
      item_id: itemId,
      title: "終わった作業",
      is_homework: true,
    });
    await Actions.updateSubtask.handler(ctx, { id: done.id, done: true });
    const countBefore = (
      await rawDb.select().from(schema.subtasks)
    ).length;
    const itemCountBefore = (await rawDb.select().from(schema.items)).length;

    const pool = await Actions.listReservePool.handler(ctx, {});
    // 完了した宿題は宿題行にならず、未完了0件のその他案件と
    // して分解対象の案件行が1行だけ出る。
    expect(pool.entries.length).toBe(1);
    expect(pool.entries[0]!.needs_decomposition).toBe(true);
    expect(pool.entries[0]!.subtask).toBeNull();
    expect((await rawDb.select().from(schema.subtasks)).length).toBe(
      countBefore,
    );
    expect((await rawDb.select().from(schema.items)).length).toBe(
      itemCountBefore,
    );
  });
});
