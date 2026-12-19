// item 195「その他案件とキューの手動出し入れ」の競合ケースの回帰
// テスト（2026-11-22、Codexのレビュー高1・高2への対応）。
// 再レビュー（2回目）の指摘も追加：高1＝開始直後に中断された案件
// の書き込み時ガード、中1＝対象消失・順位なし化のスナップショット
// 前提照合。
//
// Codexの指摘はどちらも「事前読み取りの後に状態が変わると、書き込み
// が止まらない／部分的に確定する」形なので、ここでも同じ形を再現
// する：ctx.db() が返す drizzle DB を Proxy で包み、書き込みの直前
// （外す側は詰め直し＋順位解除の UPDATE 文の実行直前、追加側は
// 最後の事前読み取り＝掃除ホールド確認の直後）と、最初の読み取り
// の直後（対象の削除・順位なし化）に干渉書き込みを差し込む。
// 干渉は生の DB に対して行う（別クライアント相当）。
//
// 確認する不変条件：
// - 高1（外す）: X=1位・B=2位・固定行=3位で、書き込み直前に B が
//   1位になる中間状態が作られても、外す操作は全体が失敗し、詰め
//   直しだけが残らない（DB は干渉が作った状態のまま）。
// - 高1（外す）: 書き込み直前に対象が固定されても同様に全体が
//   失敗し、他案件の順位は一切動かない。
// - 高2（外す）: 事前読み取りの後に着手（開始済みサブタスク）が
//   入った対象は、書き込み時点の照合で順位を外せない。
// - 再レビュー高1（外す）: 事前読み取りの後に着手してすぐ中断
//   （paused_at あり）が入った対象も、書き込み時点の照合で順位を
//   外せない（事前判定と書き込み時で「開始済み・未完了」の条件を
//   揃えた）。
// - 高2（追加）: 事前読み取りの後に対応待ちの待避が設定された
//   案件には採番できない。
// - 高2（追加）: 事前読み取りの後に掃除側の復帰待ち（restore_
//   pending）が立った案件には採番できず、掃除ホールドも消えない。
// - 再レビュー中1（外す）: 最初の読み取りの後に対象が削除された
//   ら、他案件だけを詰め直して成功を返さない。
// - 再レビュー中1（外す）: 最初の読み取りの後に対象が既に順位
//   なしになっていたら、他案件に書き込まず冪等成功を返す。
// - 再レビュー中1（外す）: 確定 UPDATE の直前に対象が削除され
//   ても失敗し、他案件の順位は一切動かない。
// - 通常経路：追加は末尾採番、外すは詰め直しと一体で確定する。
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

// 汎用ビルダーの Proxy 包み：drizzle の select ビルダーはチェーン
// のたびに新しいオブジェクトを返すため、ビルダーらしい戻り値
// （then を持つオブジェクト）は同じ共有状態で包み直してチェーンを
// 維持し、await（then）のタイミングでフックを差し込む。
function wrapBuilder(
  builder: unknown,
  state: { fromTable: unknown },
  hooks: {
    beforeAwait?: () => Promise<void>;
    afterAwait?: () => Promise<void>;
  },
): unknown {
  const target = builder as Record<PropertyKey, unknown>;
  const proxy: unknown = new Proxy(target, {
    get(t, prop) {
      if (prop === "then") {
        return (onFulfilled: unknown, onRejected: unknown) => {
          const settled = (async () => {
            if (hooks.beforeAwait) await hooks.beforeAwait();
            const rows = await new Promise((resolve, reject) => {
              (t.then as (r: typeof resolve, j: typeof reject) => void).call(
                t,
                resolve,
                reject,
              );
            });
            if (hooks.afterAwait) await hooks.afterAwait();
            return rows;
          })();
          return settled.then(
            onFulfilled as (v: unknown) => unknown,
            onRejected as (e: unknown) => unknown,
          );
        };
      }
      const value = Reflect.get(t, prop, t);
      if (typeof value === "function") {
        return (...args: unknown[]) => {
          if (prop === "from") state.fromTable = args[0];
          const result = (value as (...a: unknown[]) => unknown).apply(
            t,
            args,
          );
          if (
            result !== null &&
            typeof result === "object" &&
            typeof (result as { then?: unknown }).then === "function"
          ) {
            return wrapBuilder(result, state, hooks);
          }
          return result;
        };
      }
      return value;
    },
  });
  return proxy;
}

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

  // 干渉の差し込み先（いずれも1回きり）：
  // - beforeAll: db.all（外す側の確定 UPDATE）の実行直前
  // - afterSelectFrom: 指定テーブルからの select が解決した直後
  //   （追加側の最後の事前読み取りの直後）
  let beforeAll: (() => Promise<void>) | null = null;
  let afterSelectFrom: {
    table: unknown;
    run: () => Promise<void>;
  } | null = null;

  const wrappedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "all" && beforeAll) {
        return async (...args: unknown[]) => {
          const run = beforeAll;
          beforeAll = null;
          await run!();
          return (target.all as (...a: unknown[]) => Promise<unknown>)(
            ...args,
          );
        };
      }
      if (prop === "select" && afterSelectFrom) {
        return (...args: unknown[]) => {
          const state: { fromTable: unknown } = { fromTable: null };
          const builder = (target.select as (...a: unknown[]) => unknown)(
            ...args,
          );
          return wrapBuilder(builder, state, {
            afterAwait: async () => {
              if (afterSelectFrom && state.fromTable === afterSelectFrom.table) {
                const run = afterSelectFrom.run;
                afterSelectFrom = null;
                await run();
              }
            },
          });
        };
      }
      const value = (target as unknown as Record<PropertyKey, unknown>)[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const ctx = {
    db: () => wrappedDb,
    slug: "jin-bu-bodo",
    invocationId: "queue-membership-race-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;

  return {
    ctx,
    rawDb,
    interfereBeforeAllOnce(run: () => Promise<void>) {
      beforeAll = run;
    },
    interfereAfterSelectFromOnce(table: unknown, run: () => Promise<void>) {
      afterSelectFrom = { table, run };
    },
  };
}

async function addItem(
  db: Db,
  values: Partial<typeof schema.items.$inferInsert> & { title: string },
): Promise<number> {
  const [row] = await db
    .insert(schema.items)
    .values({ category: "テスト", ...values })
    .returning({ id: schema.items.id });
  return row!.id;
}

async function rankOf(db: Db, id: number): Promise<number | null> {
  const [row] = await db
    .select({ rank: schema.items.rank })
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return row?.rank ?? null;
}

describe("setQueueMembership の競合ケース（item 195 レビュー高1・高2＋再レビュー高1・中1）", () => {
  test("高1: 書き込み直前に B が 1 位になる中間状態では、外す操作全体が失敗し詰め直しだけ残らない", async () => {
    const h = await makeHarness();
    const x = await addItem(h.rawDb, { title: "X", rank: 1 });
    const b = await addItem(h.rawDb, { title: "B", rank: 2 });
    const locked = await addItem(h.rawDb, {
      title: "固定行",
      rank: 3,
      rankLocked: 1,
    });
    // Codexの再現ケース：X を外す確定の直前に、B が 1 位になる
    // 中間状態（X と B が同じ 1 位）が DB に作られる。
    h.interfereBeforeAllOnce(async () => {
      await h.rawDb
        .update(schema.items)
        .set({ rank: 1 })
        .where(eq(schema.items.id, b));
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: x, queued: false }),
    ).rejects.toThrow();
    // 操作は失敗し、DB は干渉が作った状態のまま（詰め直しの部分
    // 書き込みで B が別の順位へ動いたり、X の順位が消えたりしない）。
    expect(await rankOf(h.rawDb, x)).toBe(1);
    expect(await rankOf(h.rawDb, b)).toBe(1);
    expect(await rankOf(h.rawDb, locked)).toBe(3);
  });

  test("高1: 書き込み直前に対象が固定されても全体が失敗し、他案件は動かない", async () => {
    const h = await makeHarness();
    const x = await addItem(h.rawDb, { title: "X", rank: 1 });
    const b = await addItem(h.rawDb, { title: "B", rank: 2 });
    h.interfereBeforeAllOnce(async () => {
      await h.rawDb
        .update(schema.items)
        .set({ rankLocked: 1 })
        .where(eq(schema.items.id, x));
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: x, queued: false }),
    ).rejects.toThrow();
    expect(await rankOf(h.rawDb, x)).toBe(1);
    expect(await rankOf(h.rawDb, b)).toBe(2);
  });

  test("高2（外す）: 事前読み取りの後に着手が入った案件は順位を外せない", async () => {
    const h = await makeHarness();
    const x = await addItem(h.rawDb, { title: "X", rank: 1 });
    const b = await addItem(h.rawDb, { title: "B", rank: 2 });
    // 読み取り時点では未着手。確定 UPDATE の直前に着手が入る。
    h.interfereBeforeAllOnce(async () => {
      await h.rawDb.insert(schema.subtasks).values({
        itemId: x,
        title: "着手したサブタスク",
        done: 0,
        startAt: "2026-01-01T00:00:00",
      });
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: x, queued: false }),
    ).rejects.toThrow();
    expect(await rankOf(h.rawDb, x)).toBe(1);
    expect(await rankOf(h.rawDb, b)).toBe(2);
  });

  test("再レビュー高1（外す）: 事前読み取りの後に着手してすぐ中断された案件は順位を外せない", async () => {
    const h = await makeHarness();
    const x = await addItem(h.rawDb, { title: "X", rank: 1 });
    const b = await addItem(h.rawDb, { title: "B", rank: 2 });
    // 読み取り時点では未着手。確定 UPDATE の直前に着手＋中断が入る。
    // 事前判定（hasStartedUnfinishedSubtask）は中断中も拒否するが、
    // 旧ガード（liveSubtaskSql）は paused_at IS NULL を要求したため
    // 通ってしまった。開始済み・未完了の条件を揃えた今は失敗する。
    h.interfereBeforeAllOnce(async () => {
      await h.rawDb.insert(schema.subtasks).values({
        itemId: x,
        title: "着手してすぐ中断したサブタスク",
        done: 0,
        startAt: "2026-01-01T00:00:00",
        pausedAt: "2026-01-02T00:00:00",
      });
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: x, queued: false }),
    ).rejects.toThrow();
    expect(await rankOf(h.rawDb, x)).toBe(1);
    expect(await rankOf(h.rawDb, b)).toBe(2);
  });

  test("再レビュー中1（外す）: 最初の読み取りの後に対象が削除されたら、他案件を詰め直さず失敗する", async () => {
    const h = await makeHarness();
    const x = await addItem(h.rawDb, { title: "X", rank: 1 });
    const b = await addItem(h.rawDb, { title: "B", rank: 2 });
    // 最初の案件読み取りの直後、順位スナップショットの取得前に対象
    // が削除される。スナップショットに対象が無ければ、他案件だけ
    // 詰め直して成功を返してはいけない。
    h.interfereAfterSelectFromOnce(schema.items, async () => {
      await h.rawDb.delete(schema.items).where(eq(schema.items.id, x));
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: x, queued: false }),
    ).rejects.toThrow();
    // B は詰め直しで 1 位へ動いていない（書き込み自体が行われない）。
    expect(await rankOf(h.rawDb, b)).toBe(2);
  });

  test("再レビュー中1（外す）: 最初の読み取りの後に対象が既に順位なしになっていたら、他案件に書き込まず冪等成功する", async () => {
    const h = await makeHarness();
    const x = await addItem(h.rawDb, { title: "X", rank: 1 });
    const b = await addItem(h.rawDb, { title: "B", rank: 2 });
    // 最初の案件読み取りの直後、順位スナップショットの取得前に対象
    // の順位が外れる。冪等成功だが、他案件の詰め直しは行わない。
    h.interfereAfterSelectFromOnce(schema.items, async () => {
      await h.rawDb
        .update(schema.items)
        .set({ rank: null })
        .where(eq(schema.items.id, x));
    });
    const removed = await Actions.setQueueMembership.handler(h.ctx, {
      id: x,
      queued: false,
    });
    expect(removed).toEqual({ ok: true, queued: false, rank: null });
    expect(await rankOf(h.rawDb, x)).toBeNull();
    // B は 2 位のまま（詰め直しの書き込みが行われていない）。
    expect(await rankOf(h.rawDb, b)).toBe(2);
  });

  test("再レビュー中1（外す）: 確定 UPDATE の直前に対象が削除されても失敗し、他案件は動かない", async () => {
    const h = await makeHarness();
    const x = await addItem(h.rawDb, { title: "X", rank: 1 });
    const b = await addItem(h.rawDb, { title: "B", rank: 2 });
    // スナップショット取得後、確定 UPDATE の直前に対象が削除される。
    // 全順位行のスナップショット照合と、対象行の存在・順位・固定の
    // 書き込み時点照合のどちらかが文全体を不成立にする。
    h.interfereBeforeAllOnce(async () => {
      await h.rawDb.delete(schema.items).where(eq(schema.items.id, x));
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: x, queued: false }),
    ).rejects.toThrow();
    expect(await rankOf(h.rawDb, b)).toBe(2);
  });

  test("高2（追加）: 事前読み取りの後に対応待ちの待避が設定された案件には採番できない", async () => {
    const h = await makeHarness();
    const y = await addItem(h.rawDb, { title: "Y", rank: null });
    await addItem(h.rawDb, { title: "既存", rank: 1 });
    // 最後の事前読み取り（掃除ホールド確認）の直後に待避が入る。
    h.interfereAfterSelectFromOnce(schema.queueCleanupHolds, async () => {
      await h.rawDb.insert(schema.waitingQueueHolds).values({
        itemId: y,
        requestId: "race-req",
        heldRank: 2,
      });
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: y, queued: true }),
    ).rejects.toThrow();
    expect(await rankOf(h.rawDb, y)).toBeNull();
    const holds = await h.rawDb
      .select()
      .from(schema.waitingQueueHolds)
      .where(eq(schema.waitingQueueHolds.itemId, y));
    expect(holds.length).toBe(1);
  });

  test("高2（追加）: 事前読み取りの後に掃除側の復帰待ちが立った案件には採番できず、掃除ホールドも消えない", async () => {
    const h = await makeHarness();
    const z = await addItem(h.rawDb, { title: "Z", rank: null });
    await addItem(h.rawDb, { title: "既存", rank: 1 });
    h.interfereAfterSelectFromOnce(schema.queueCleanupHolds, async () => {
      await h.rawDb.insert(schema.queueCleanupHolds).values({
        itemId: z,
        reason: "only_future",
        heldRank: 2,
        restorePending: 1,
      });
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: z, queued: true }),
    ).rejects.toThrow();
    expect(await rankOf(h.rawDb, z)).toBeNull();
    const holds = await h.rawDb
      .select()
      .from(schema.queueCleanupHolds)
      .where(eq(schema.queueCleanupHolds.itemId, z));
    expect(holds.length).toBe(1);
    expect(holds[0]?.restorePending).toBe(1);
  });

  test("高2（追加）: 掃除側の復帰待ちは事前読み取りでも拒否される", async () => {
    const h = await makeHarness();
    const z = await addItem(h.rawDb, { title: "Z", rank: null });
    await h.rawDb.insert(schema.queueCleanupHolds).values({
      itemId: z,
      reason: "only_future",
      heldRank: 2,
      restorePending: 1,
    });
    await expect(
      Actions.setQueueMembership.handler(h.ctx, { id: z, queued: true }),
    ).rejects.toThrow("順位の復帰待ち");
    expect(await rankOf(h.rawDb, z)).toBeNull();
  });

  test("通常経路: 外すは詰め直しと一体で確定し、追加は末尾に採番される", async () => {
    const h = await makeHarness();
    const x = await addItem(h.rawDb, { title: "X", rank: 1 });
    const b = await addItem(h.rawDb, { title: "B", rank: 2 });
    const locked = await addItem(h.rawDb, {
      title: "固定行",
      rank: 3,
      rankLocked: 1,
    });
    const removed = await Actions.setQueueMembership.handler(h.ctx, {
      id: x,
      queued: false,
    });
    expect(removed).toEqual({ ok: true, queued: false, rank: null });
    expect(await rankOf(h.rawDb, x)).toBeNull();
    expect(await rankOf(h.rawDb, b)).toBe(1);
    expect(await rankOf(h.rawDb, locked)).toBe(3);

    const y = await addItem(h.rawDb, { title: "Y", rank: null });
    const added = await Actions.setQueueMembership.handler(h.ctx, {
      id: y,
      queued: true,
    });
    expect(added.ok).toBe(true);
    expect(added.queued).toBe(true);
    // 末尾＝固定行（3位）の直後ではなく、最大順位＋1。
    expect(added.rank).toBe(4);
    expect(await rankOf(h.rawDb, y)).toBe(4);
  });
});
