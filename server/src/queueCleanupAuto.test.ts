// キュー自動掃除の回帰テスト（item 178 実装ステップ5、
// subtask 873、2026-11-21、834の設計、migration 0048）。
//
// 固定する条件：
// - 候補条件（未来予定だけ／未完了サブタスク0件）を成立させる
//   書き込みと同じ処理で、案件は自動でキューから外れ、順位は
//   queue_cleanup_holds に待避される（held_rank＝元の順位）。
//   外した区間は詰め直されるが、本人が決めた相対順は変わらない。
// - 条件が解消されたら（着手可能なサブタスクの追加など）元の
//   順位への復帰が試みられ、成功すれば待避は消える。区間に
//   空きが無ければ「順位の復帰待ち」（restore_pending）になり、
//   勝手な位置には置かれない。空きができて次の書き込みが
//   来たら復帰する。
// - 絶対に触らない：手動除外中の案件／対応待ち・結果待ちの
//   案件／開始済みサブタスクがある案件／順位固定中の案件。
// - 手動で順位を置くと待避は消費される。
// - 手動除外の解除は復帰の試行だけを行い、その場で掃除は
//   走らない（次の条件変更の書き込みから対象に戻る）。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

const NOW_LOCAL = "2026-11-21T17:00:00";
const FUTURE = "2026-12-01T09:00:00";
const PAST = "2026-11-01T09:00:00";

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
    invocationId: "queue-cleanup-auto-test",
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

type Db = ReturnType<typeof drizzle<typeof schema>>;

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

async function insertItem(
  db: Db,
  title: string,
  opts: {
    rank?: number | null;
    rankLocked?: number;
    status?: string | null;
  } = {},
) {
  const [row] = await db
    .insert(schema.items)
    .values({
      category: "テスト",
      title,
      status: (opts.status ?? null) as never,
      rank: opts.rank ?? null,
      rankLocked: opts.rankLocked ?? 0,
    })
    .returning({ id: schema.items.id });
  return row!.id;
}

async function holdRows(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.queueCleanupHolds)
    .where(eq(schema.queueCleanupHolds.itemId, itemId));
}

async function rankOf(db: Db, itemId: number) {
  const [row] = await db
    .select({ rank: schema.items.rank })
    .from(schema.items)
    .where(eq(schema.items.id, itemId));
  return row!.rank;
}

describe("自動掃除：外れる", () => {
  test("最後のサブタスクが完了した書き込みで外れ、順位が待避され、後ろが詰まる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await insertItem(rawDb, "前の案件", { rank: 1 });
    const b = await insertItem(rawDb, "掃除される案件", { rank: 2 });
    const c = await insertItem(rawDb, "後ろの案件", { rank: 3 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: b,
      title: "唯一の作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, { id: sub, done: true });

    expect(await rankOf(rawDb, b)).toBeNull();
    const holds = await holdRows(rawDb, b);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.reason).toBe("no_open_subtasks");
    expect(holds[0]!.heldRank).toBe(2);
    expect(holds[0]!.prevItemId).toBe(a);
    expect(holds[0]!.nextItemId).toBe(c);
    // 相対順はそのまま、区間だけ詰まる。
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(await rankOf(rawDb, c)).toBe(2);

    const s = await summaryItem(ctx, b);
    expect(s.queue_cleanup_hold).toEqual({
      reason: "no_open_subtasks",
      held_rank: 2,
      restore_pending: false,
    });
  });

  test("サブタスクを全部消した書き込みでも外れる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "消したら空になる案件", { rank: 1 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "消す作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.deleteSubtask.handler(ctx, { id: sub });
    expect(await rankOf(rawDb, id)).toBeNull();
    expect(await holdRows(rawDb, id)).toHaveLength(1);
  });
});

describe("自動掃除：復帰", () => {
  test("未来予定が解消されたら元の順位・相対順で戻る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await insertItem(rawDb, "前の案件", { rank: 1 });
    const b = await insertItem(rawDb, "戻る案件", { rank: 2 });
    const c = await insertItem(rawDb, "後ろの案件", { rank: 3 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: b,
      title: "未来の作業",
      people: "Muse サブエージェント 1",
      est_start_at: FUTURE,
    });
    // 未来予定だけになった時点で外れている。
    expect(await rankOf(rawDb, b)).toBeNull();

    // 着手可能なサブタスクを足しただけでは戻らない：親案件の
    // est_start_at に未来予定が集約されている間は、ステップ3の
    // 分類でも案件全体が未来予定扱いのため（SQL判定と一致）。
    await Actions.createSubtask.handler(ctx, {
      item_id: b,
      title: "いま着手できる作業",
      people: "Muse サブエージェント 1",
    });
    expect(await rankOf(rawDb, b)).toBeNull();

    // 未来予定を過去へ移したら条件が解消され、元の2位に戻る。
    await Actions.updateSubtask.handler(ctx, {
      id: sub,
      est_start_at: PAST,
    });
    expect(await rankOf(rawDb, b)).toBe(2);
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(await rankOf(rawDb, c)).toBe(3);
    expect(await holdRows(rawDb, b)).toHaveLength(0);
    expect((await summaryItem(ctx, b)).queue_cleanup_hold).toBeNull();
  });

  test("未来予定が着手可能に変わったら戻る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "予定が前倒しになる案件", {
      rank: 1,
    });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "12月の作業",
      people: "Muse サブエージェント 1",
      est_start_at: FUTURE,
    });
    expect(await rankOf(rawDb, id)).toBeNull();

    await Actions.updateSubtask.handler(ctx, {
      id: sub,
      est_start_at: PAST,
    });
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await holdRows(rawDb, id)).toHaveLength(0);
  });

  test("区間に空きが無ければ復帰待ちになり、空きができたら戻る", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 固定1位と固定4位に挟まれた区間（2位・3位の2枠）。
    const l1 = await insertItem(rawDb, "固定の前の案件", {
      rank: 1,
      rankLocked: 1,
    });
    const a = await insertItem(rawDb, "区間の案件A", { rank: 2 });
    const x = await insertItem(rawDb, "待避される案件X", { rank: 3 });
    const l2 = await insertItem(rawDb, "固定の後ろの案件", {
      rank: 4,
      rankLocked: 1,
    });
    void l1;
    void l2;

    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: x,
      title: "終わる作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, { id: sub, done: true });
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(2);

    // 空いた3位に別の案件を手動で置いて区間を埋める。
    const w = await insertItem(rawDb, "割り込む案件W", { rank: null });
    await rawDb
      .update(schema.items)
      .set({ rank: 3 })
      .where(eq(schema.items.id, w));
    expect(await rankOf(rawDb, w)).toBe(3);

    // X に着手可能な作業が増えても、区間に空きが無いので戻れない。
    await Actions.createSubtask.handler(ctx, {
      item_id: x,
      title: "新しい作業",
      people: "Muse サブエージェント 1",
    });
    expect(await rankOf(rawDb, x)).toBeNull();
    const pending = await summaryItem(ctx, x);
    expect(pending.queue_cleanup_hold).toEqual({
      reason: "no_open_subtasks",
      held_rank: 3,
      restore_pending: true,
    });

    // W が消えて空きができ、次の書き込みで元の3位に戻る。
    await Actions.deleteItem.handler(ctx, { id: w });
    await Actions.createSubtask.handler(ctx, {
      item_id: x,
      title: "もう一つの作業",
      people: "Muse サブエージェント 1",
    });
    expect(await rankOf(rawDb, x)).toBe(3);
    expect(await rankOf(rawDb, a)).toBe(2);
    expect(await holdRows(rawDb, x)).toHaveLength(0);
  });

  test("手動で順位を置くと待避は消費される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "手で戻す案件", { rank: 1 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "未来の作業",
      people: "Muse サブエージェント 1",
      est_start_at: FUTURE,
    });
    void sub;
    expect(await holdRows(rawDb, id)).toHaveLength(1);

    await rawDb
      .update(schema.items)
      .set({ rank: 5 })
      .where(eq(schema.items.id, id));
    expect(await rankOf(rawDb, id)).toBe(5);
    expect(await holdRows(rawDb, id)).toHaveLength(0);
  });
});

describe("自動掃除：触らないもの", () => {
  test("手動除外中の案件は条件に当たっても外れず、解除直後も掃除されない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "除外中の案件", { rank: 1 });
    await Actions.setQueueExcluded.handler(ctx, { id, excluded: true });

    // 未来予定だけ（＝候補条件）にしても外れない。
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "未来の作業",
      people: "Muse サブエージェント 1",
      est_start_at: FUTURE,
    });
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await holdRows(rawDb, id)).toHaveLength(0);

    // 除外を解除しても、その場では掃除されない（復帰の試行だけ）。
    await Actions.setQueueExcluded.handler(ctx, { id, excluded: false });
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await holdRows(rawDb, id)).toHaveLength(0);

    // 次の条件変更の書き込みからは対象に戻る。
    const { id: sub2 } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "もう一つの未来の作業",
      people: "Muse サブエージェント 1",
      est_start_at: FUTURE,
    });
    void sub2;
    expect(await rankOf(rawDb, id)).toBeNull();
    expect(await holdRows(rawDb, id)).toHaveLength(1);
  });

  test("結果待ちの間は外れず、キュー内に戻った書き込みで外れる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "結果待ちの案件", {
      rank: 1,
      status: "結果待ち",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "未来の作業",
      people: "Muse サブエージェント 1",
      est_start_at: FUTURE,
    });
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await holdRows(rawDb, id)).toHaveLength(0);

    await Actions.updateItem.handler(ctx, { id, status: null });
    expect(await rankOf(rawDb, id)).toBeNull();
    const holds = await holdRows(rawDb, id);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.reason).toBe("only_future");
  });

  test("開始済みサブタスクがある案件は、予定が未来でも外れない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "作業中の案件", { rank: 1 });
    const { id: sub } = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "先に始めた作業",
      people: "Muse サブエージェント 1",
    });
    // 先に開始してから、予定だけ未来へ移す（作業中）。
    await Actions.updateSubtask.handler(ctx, {
      id: sub,
      start_at: PAST,
    });
    await Actions.updateSubtask.handler(ctx, {
      id: sub,
      est_start_at: FUTURE,
    });
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await holdRows(rawDb, id)).toHaveLength(0);
  });

  test("ブロック中（本人の確認待ち）が混ざる案件は外れない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "確認待ちが混ざる案件", {
      rank: 1,
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "未来の作業",
      people: "Muse サブエージェント 1",
      est_start_at: FUTURE,
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "本人の確認",
      people: "オーナー",
    });
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await holdRows(rawDb, id)).toHaveLength(0);
  });

  test("順位固定中の案件は外れず、固定を外した書き込みで外れる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "固定中の案件", {
      rank: 1,
      rankLocked: 1,
      status: "結果待ち",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "未来の作業",
      people: "Muse サブエージェント 1",
      est_start_at: FUTURE,
    });
    await Actions.updateItem.handler(ctx, { id, status: null });
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await holdRows(rawDb, id)).toHaveLength(0);

    await rawDb
      .update(schema.items)
      .set({ rankLocked: 0 })
      .where(eq(schema.items.id, id));
    expect(await rankOf(rawDb, id)).toBeNull();
    expect(await holdRows(rawDb, id)).toHaveLength(1);
  });
});
