// 第9回再審査（subtask 910、2026-11-21）の回帰テスト。
// 中：掃除ホールドの held_rank は、着手時の目標順位から変わり
//   得る。A が1位で作業中、B が2位、X が順位なしの配置で X を
//   front 着手すると A1位・X2位・B3位になる。その直後に A の
//   最後のサブタスクを完了すると自動掃除で A が外れ、X1位・
//   B2位に詰まる。続けて X の最後のサブタスクを完了すると、
//   X は held_rank=1 で待避され、B が1位になる。着手時の
//   targetRank は2のため、従来のホールド照合（held_rank が計
//   画の目標順位と一致すること）は外れ、最終順位「B 1位」は
//   expected と afterMinus のどちらにも一致せず、確定済みの
//   着手が失敗扱い（consistent:false → 補償処理）になってい
//   た。挿入の着地が確認済みで、対象が現在順位なしで掃除ホー
//   ルドを持つ場合は、掃除時の順位が当初の目標順位と変わって
//   いても、その待避を保持する。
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
    invocationId: "rereview910-test",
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

async function statusOf(db: Db, id: number) {
  const [row] = await db.select({ status: schema.items.status }).from(schema.items).where(eq(schema.items.id, id));
  return row!.status;
}

async function cleanupHoldOf(db: Db, id: number) {
  return await db.select().from(schema.queueCleanupHolds).where(eq(schema.queueCleanupHolds.itemId, id));
}

async function subtasksOf(db: Db, itemId: number) {
  return await db.select().from(schema.subtasks).where(eq(schema.subtasks.itemId, itemId));
}

describe("第9回再審査 中（subtask 910）", () => {
  test("startWork front: 対象自身が詰め直しで繰り上がってから待避されても、確定済みの着手は失敗扱いにならない", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    const a = await insertItem(rawDb, "A", { rank: 1 });
    const b = await insertItem(rawDb, "B", { rank: 2 });
    const x = await insertItem(rawDb, "X", { rank: null });
    // A を作業中にする（開始済み・未完了のサブタスクを持つ）。
    // front 着手の挿入位置は先頭から連続する作業中案件の直後に
    // なるため、X の目標順位は2になる。
    const aStart = await Actions.startWork.handler(ctx, {
      item_id: a, people: "Muse サブエージェント 1", title: "Aの作業", mode: "keep",
    });
    expect(aStart.ok).toBe(true);
    expect(await rankOf(rawDb, a)).toBe(1);
    const aSubs = await subtasksOf(rawDb, a);
    expect(aSubs).toHaveLength(1);
    expect(aSubs[0]!.startAt).not.toBeNull();
    expect(aSubs[0]!.done).toBe(0);

    afterBatchOnce(async () => {
      // バッチ確定直後：A1位・X2位・B3位（X の targetRank は2）。
      expect(await rankOf(rawDb, a)).toBe(1);
      expect(await rankOf(rawDb, x)).toBe(2);
      expect(await rankOf(rawDb, b)).toBe(3);
      // A の最後のサブタスクを完了すると、自動掃除で A が外れ
      // て X が1位・B が2位へ詰まる。
      await Actions.updateSubtask.handler(ctx, { id: aSubs[0]!.id, done: true });
      expect(await rankOf(rawDb, a)).toBeNull();
      expect(await rankOf(rawDb, x)).toBe(1);
      expect(await rankOf(rawDb, b)).toBe(2);
      // 続けて X の最後のサブタスクを完了すると、X は
      // held_rank=1 で待避され、B が1位になる。着手時の目標順
      // 位（2）と held_rank（1）が食い違う配置。
      const xSubs = await subtasksOf(rawDb, x);
      expect(xSubs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: xSubs[0]!.id, done: true });
      expect(await rankOf(rawDb, x)).toBeNull();
      const holdsInHook = await cleanupHoldOf(rawDb, x);
      expect(holdsInHook).toHaveLength(1);
      expect(holdsInHook[0]!.heldRank).toBe(1);
      expect(await rankOf(rawDb, b)).toBe(1);
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    // 着手は成功として返り、X の完了（サブタスク完了）と待避
    // が保たれ、B は1位のまま。
    expect(res.ok).toBe(true);
    expect(await statusOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, x)).toBeNull();
    const holds = await cleanupHoldOf(rawDb, x);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.heldRank).toBe(1);
    expect(holds[0]!.reason).toBe("no_open_subtasks");
    expect(await rankOf(rawDb, b)).toBe(1);
    const xSubsAfter = await subtasksOf(rawDb, x);
    expect(xSubsAfter).toHaveLength(1);
    expect(xSubsAfter[0]!.done).toBe(1);
  });
});
