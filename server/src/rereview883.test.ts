// 第5回再審査（subtask 883、2026-11-21）の回帰テスト。
// 高1：自動掃除側の順位の復帰待ち（queue_cleanup_holds）も
//   待避側と統合して扱い、front 着手で上書きしない。
// 高2：front 挿入の着地後に本人が順位を外したら、事後検証は
//   再挿入せず、挿入でずらした行を挿入前へ戻して着手を取り消す。
// 高3：再試行の照合と再計画の間に復帰待ちが解消されても、
//   当初の根拠を保持して front へ切り替えない。照合クエリの
//   失敗は fail closed（崩壊扱い）。
// 中1：掃除 SQL（migration 0049）が担当者名の前後の空白を
//   除いて照合し、blocked の案件を only_future と誤判定しない。
// 中2：中断中（paused_at）のサブタスクは work_availability で
//   paused（blocked）に分類し、着手可能に数えない。
// 完了案件の直接検査：着手が失敗した完了案件では、子・順位・
//   活動文のいずれも残らない。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

type Db = LibSQLDatabase<typeof schema>;
const FUTURE = "2026-12-01T09:00:00";

async function makeHarness() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });
  let afterBatch: (() => Promise<void>) | null = null;
  const wrappedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "batch") {
        return async (statements: unknown) => {
          const results = (await (target.batch as (s: never) => Promise<unknown>)(
            statements as never,
          )) as unknown[];
          if (afterBatch) {
            const run = afterBatch;
            afterBatch = null;
            await run();
          }
          return results;
        };
      }
      const value = (target as unknown as Record<PropertyKey, unknown>)[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const ctx = {
    db: () => wrappedDb,
    slug: "jin-bu-bodo",
    invocationId: "scratch883-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return {
    ctx,
    rawDb,
    afterBatchOnce(run: () => Promise<void>) {
      afterBatch = run;
    },
  };
}

async function insertItem(db: Db, title: string, opts: { rank?: number | null; rankLocked?: number } = {}) {
  const [row] = await db.insert(schema.items).values({
    category: "テスト", title, status: null as never,
    rank: opts.rank ?? null, rankLocked: opts.rankLocked ?? 0,
  }).returning({ id: schema.items.id });
  return row!.id;
}

async function rankOf(db: Db, id: number) {
  const [row] = await db.select({ rank: schema.items.rank }).from(schema.items).where(eq(schema.items.id, id));
  return row!.rank;
}

async function cleanupHoldOf(db: Db, id: number) {
  return await db.select().from(schema.queueCleanupHolds).where(eq(schema.queueCleanupHolds.itemId, id));
}

// 掃除の復帰待ち（restore_pending=1）の X を作る：
// 1位は空き、A=2位、固定 L1=3位、X=4位（元区間は4位のみ）、固定 L2=5位。
// X を掃除で外した後、4位を W で埋めると X の元区間は満杯だが
// 先頭側（1位）は空いているので、front 挿入が通ってしまう配置。
async function makeRestorePendingX(ctx: Ctx, rawDb: Db) {
  const a = await insertItem(rawDb, "A", { rank: 2 });
  const l1 = await insertItem(rawDb, "固定L1", { rank: 3, rankLocked: 1 });
  const x = await insertItem(rawDb, "X", { rank: 4 });
  const l2 = await insertItem(rawDb, "固定L2", { rank: 5, rankLocked: 1 });
  void l1; void l2;
  const { id: sub } = await Actions.createSubtask.handler(ctx, {
    item_id: x, title: "終わる作業", people: "Muse サブエージェント 1",
  });
  await Actions.updateSubtask.handler(ctx, { id: sub, done: true });
  expect(await rankOf(rawDb, x)).toBeNull();
  const w = await insertItem(rawDb, "W", { rank: null });
  await rawDb.update(schema.items).set({ rank: 4 }).where(eq(schema.items.id, w));
  await Actions.createSubtask.handler(ctx, {
    item_id: x, title: "新しい作業", people: "Muse サブエージェント 1",
  });
  expect(await rankOf(rawDb, x)).toBeNull();
  const holds = await cleanupHoldOf(rawDb, x);
  expect(holds).toHaveLength(1);
  expect(holds[0]!.restorePending).toBe(1);
  return { a, x, w };
}

describe("第5回再審査 高3（subtask 883）", () => {
  test("startWork: 再試行の照合と再計画の間に復帰待ちが解消されても front へ切り替わらない", async () => {
    const client = createClient({ url: ":memory:" });
    const dir = join(import.meta.dir, "../../drizzle");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    for (const f of files) {
      await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
    }
    // waiting_queue_holds の SELECT が2回目（＝再試行の照合）を返した
    // 直後に復帰待ちを解消する（待避行そのものを消す＝待避の解除）。
    // 3回目（＝再計画の読み）は行が無いので 0 を見る。
    let holdsSelects = 0;
    let clearDone = false;
    let xId = 0;
    const countingClient = new Proxy(client, {
      get(target, prop) {
        if (prop === "execute") {
          return async (arg: unknown) => {
            const sql = typeof arg === "string" ? arg : (arg as { sql?: string })?.sql ?? "";
            const isHolds = sql.trimStart().toLowerCase().startsWith("select")
              && sql.includes("waiting_queue_holds");
            const result = await (target.execute as (a: unknown) => Promise<unknown>)(arg);
            if (isHolds && !clearDone) {
              holdsSelects++;
              if (holdsSelects === 2) {
                clearDone = true;
                await rawDbRef!.delete(schema.waitingQueueHolds)
                  .where(eq(schema.waitingQueueHolds.itemId, xId));
              }
            }
            return result;
          };
        }
        const value = (target as unknown as Record<PropertyKey, unknown>)[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const rawDb = drizzle(countingClient as never, { schema });
    let rawDbRef: Db | null = rawDb;
    let interfere: (() => Promise<void>) | null = null;
    const wrappedDb = new Proxy(rawDb, {
      get(target, prop) {
        if (prop === "batch") {
          return async (statements: unknown) => {
            if (interfere) {
              const run = interfere;
              interfere = null;
              await run();
            }
            return (target.batch as (s: never) => Promise<unknown>)(statements as never);
          };
        }
        const value = (target as unknown as Record<PropertyKey, unknown>)[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const ctx = {
      db: () => wrappedDb,
      slug: "jin-bu-bodo",
      invocationId: "scratch883-h3",
      spaceDir: "/tmp",
      blobs: undefined,
      invalidateQueries: () => {},
      agent: { spawnTask: async () => {} },
      executePrivileged: async () => {
        throw new Error("privileged unavailable in tests");
      },
    } as unknown as Ctx;
    const a = await insertItem(rawDb, "A", { rank: 1 });
    const x = await insertItem(rawDb, "X", { rank: null });
    xId = x;
    await rawDb.insert(schema.waitingQueueHolds).values({
      itemId: x, requestId: "req-h3", heldRank: 2, restorePending: 1,
    });
    // 活動文の既存行を作っておき、試行1のバッチ直前に消すことで
    // 活動文 CAS を外して再試行へ持ち込む（復帰待ちには触らない）。
    await rawDb.insert(schema.peopleActivities).values({
      name: "Muse サブエージェント 1", activity: "前の作業", itemId: x, writeToken: "tok-h3-old",
    });
    interfere = async () => {
      await rawDb.delete(schema.peopleActivities)
        .where(eq(schema.peopleActivities.itemId, x));
    };
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    const subs = await rawDb.select().from(schema.subtasks).where(eq(schema.subtasks.itemId, x));
    expect(res.ok).toBe(false);
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(subs).toHaveLength(0);
  });
});

describe("第5回再審査 高1（subtask 883）", () => {
  test("startWork front: 掃除の復帰待ち X に順位を付けない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { a, x } = await makeRestorePendingX(ctx, rawDb);
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    expect(res.ok).toBe(true);
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(2);
    expect((await cleanupHoldOf(rawDb, x))).toHaveLength(1);
  });

  test("createSubtask front: 掃除の復帰待ち X に順位を付けない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { x } = await makeRestorePendingX(ctx, rawDb);
    const res = await Actions.createSubtask.handler(ctx, {
      item_id: x, title: "Xの作業2", people: "Muse サブエージェント 1",
      start_at: "2026-11-21T15:00", mode: "front",
    });
    expect(res.id).toBeGreaterThan(0);
    expect(await rankOf(rawDb, x)).toBeNull();
    expect((await cleanupHoldOf(rawDb, x))).toHaveLength(1);
  });
});

describe("第5回再審査 高2（subtask 883）", () => {
  test("startWork front: バッチ確定後に順位を外されても事後検証で戻さない", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    const a = await insertItem(rawDb, "A", { rank: 1 });
    const x = await insertItem(rawDb, "X", { rank: null });
    // バッチ確定直後（＝事後検証の読み取り前）に本人が X の順位を外す。
    afterBatchOnce(async () => {
      await rawDb.update(schema.items).set({ rank: null }).where(eq(schema.items.id, x));
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    const subs = await rawDb.select().from(schema.subtasks).where(eq(schema.subtasks.itemId, x));
    expect(res.ok).toBe(false);
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(subs).toHaveLength(0);
  });
});

describe("第5回再審査 中1（subtask 883、migration 0049）", () => {
  test("担当者名に空白が混ざる blocked 案件を自動掃除しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    void ctx;
    const id = await insertItem(rawDb, "空白混ざりの本人担当", { rank: 1 });
    await rawDb.insert(schema.subtasks).values({
      itemId: id,
      title: "未来の本人作業",
      people: "Muse サブエージェント 1、 オーナー",
      estStartAt: FUTURE,
    });
    // サブタスク insert のトリガーで掃除判定が走った後の状態。
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await cleanupHoldOf(rawDb, id)).toHaveLength(0);
  });

  test("対照：未来予定だけの作業者担当は only_future で待避される", async () => {
    const { rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "未来だけの案件", { rank: 1 });
    await rawDb.insert(schema.subtasks).values({
      itemId: id,
      title: "未来の作業",
      people: "Muse サブエージェント 1",
      estStartAt: FUTURE,
    });
    expect(await rankOf(rawDb, id)).toBeNull();
    const holds = await cleanupHoldOf(rawDb, id);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.reason).toBe("only_future");
  });
});

describe("第5回再審査 中2（subtask 883）", () => {
  test("中断中だけの案件は has_startable が立たず next_startable_title も null", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "中断中だけの案件", { rank: 1 });
    await rawDb.insert(schema.subtasks).values({
      itemId: id,
      title: "中断中の作業",
      people: "Muse サブエージェント 1",
      startAt: "2026-11-21T10:00:00",
      pausedAt: "2026-11-21T11:00:00",
    });
    const summary = await Actions.listSummary.handler(ctx, {
      now_local: "2026-11-21T17:00:00",
      now_ms: 1795249200000,
      today_start_local: "2026-11-21T00:00:00",
      today_end_local: "2026-11-21T23:59:59",
      report_seen_ms: 0,
    });
    const item = summary.items.find((i) => i.id === id)!;
    expect(item.work_availability.subtasks[0]!.reason).toBe("paused");
    expect(item.work_availability.has_startable).toBe(false);
    expect(item.next_startable_title).toBeNull();
  });
});

describe("完了案件の着手失敗の直接検査（subtask 883）", () => {
  test("mode 未指定で失敗した完了案件には子・順位・活動文が残らない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "完了案件", { rank: null });
    await rawDb
      .update(schema.items)
      .set({ status: "完了" as never })
      .where(eq(schema.items.id, id));
    const res = await Actions.startWork.handler(ctx, {
      item_id: id,
      people: "Muse サブエージェント 1",
      title: "再開作業",
    });
    expect(res.ok).toBe(false);
    const [item] = await rawDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.id, id));
    expect(item!.status).toBe("完了");
    expect(item!.rank).toBeNull();
    const subs = await rawDb
      .select()
      .from(schema.subtasks)
      .where(eq(schema.subtasks.itemId, id));
    expect(subs).toHaveLength(0);
    const acts = await rawDb
      .select()
      .from(schema.peopleActivities)
      .where(eq(schema.peopleActivities.itemId, id));
    expect(acts).toHaveLength(0);
  });
});
