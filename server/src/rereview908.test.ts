// 第8回再審査（subtask 908、2026-11-21）の回帰テスト。
// 高：front 着手の確定後に最後のサブタスクが完了し、自動掃除が
//   順位を外した状態で、事後検証が親を「ステータスなし・順位な
//   し」と読んだ直後、修復 UPDATE の直前に別操作で案件を完了
//   すると、従来の修復 UPDATE は書き込み時点の完了を NULL へ
//   戻して（再オープン）しまった。あわせて、順位維持（keep）の
//   着手では insertLandedConfirmed が立たないため、親の読み取り
//   前に完了していても同じ再オープンに進んでいた。着手の確定
//   は挿入の有無にかかわらず扱い、修復 UPDATE には読み取り時
//   点の親の状態（status／rank）を前提として持たせる。
// 中：A が2位、X が順位なしの状態から X を空いている1位へ挿
//   入し、その後 A を完了にしてから X の最後のサブタスクを完
//   了すると、X の掃除ホールドは held_rank=1・前後とも NULL に
//   なる。計画時の次の案件は A のため、従来のホールド照合（前
//   後案件の一致必須）は外れ、確定済みの着手が失敗扱いになっ
//   ていた。ホールド照合は held_rank の一致とホールドの存在を
//   主とし、前後案件の一致は必須条件から外す。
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
  // 修復 UPDATE の直前に割り込むためのフック：items への UPDATE
  // が単文で実行される直前に1回だけ走る。drizzle の単文実行は
  // libsql クライアントの execute を通るため、そこで横取りする
  // （バッチ内の文は client.batch を通るので対象にならない）。
  let beforeItemsUpdate: (() => Promise<void>) | null = null;
  const rawExecute = client.execute.bind(client);
  (client as unknown as { execute: unknown }).execute = async (
    stmt: unknown,
  ) => {
    const sqlText =
      typeof stmt === "string"
        ? stmt
        : ((stmt as { sql?: string }).sql ?? "");
    if (beforeItemsUpdate && /^\s*update\s+"items"/i.test(sqlText)) {
      const run = beforeItemsUpdate;
      beforeItemsUpdate = null;
      await run();
    }
    return (rawExecute as (s: unknown) => Promise<unknown>)(stmt);
  };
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
    invocationId: "rereview908-test",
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
    beforeItemsUpdateOnce(run: () => Promise<void>) {
      beforeItemsUpdate = run;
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

describe("第8回再審査 高（subtask 908）", () => {
  test("startWork front: 親の読み取り後・修復 UPDATE の直前に完了しても、修復が完了を再オープンしない", async () => {
    const { ctx, rawDb, afterBatchOnce, beforeItemsUpdateOnce } =
      await makeHarness();
    const a = await insertItem(rawDb, "A", { rank: 1 });
    const x = await insertItem(rawDb, "X", { rank: null });
    // バッチ確定直後に最後のサブタスクを完了し、自動掃除に X を
    // 待避させる（親は「ステータスなし・順位なし」で読み取られ
    // る）。その読み取りの後、修復 UPDATE が実行される直前に、
    // 別操作で案件自体を完了する。
    afterBatchOnce(async () => {
      const subs = await subtasksOf(rawDb, x);
      expect(subs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: subs[0]!.id, done: true });
      expect(await rankOf(rawDb, x)).toBeNull();
      expect(await statusOf(rawDb, x)).toBeNull();
      beforeItemsUpdateOnce(async () => {
        await Actions.updateItem.handler(ctx, { id: x, status: "完了" });
        expect(await statusOf(rawDb, x)).toBe("完了");
      });
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    // 着手は成功として返り、修復 UPDATE の直前に成立した完了が
    // そのまま保持される（status が NULL へ戻らない）。作った
    // サブタスクも取り消しで消えない。
    expect(res.ok).toBe(true);
    expect(await statusOf(rawDb, x)).toBe("完了");
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(1);
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });

  test("startWork keep: 親の読み取り前に完了していても、事後検証が完了を再オープンせず着手も取り消さない", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    const x = await insertItem(rawDb, "X", { rank: 1 });
    // 順位維持の着手。バッチ確定直後（＝事後検証の読み取り前）
    // に最後のサブタスクを完了し、続けて案件自体も完了する。
    // keep では insertLandedConfirmed が立たないため、従来は
    // 「完了のまま」を不整合として修復 UPDATE で再オープンし、
    // 最終的に着手自体を取り消していた。
    afterBatchOnce(async () => {
      const subs = await subtasksOf(rawDb, x);
      expect(subs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: subs[0]!.id, done: true });
      await Actions.updateItem.handler(ctx, { id: x, status: "完了" });
      expect(await statusOf(rawDb, x)).toBe("完了");
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "keep",
    });
    expect(res.ok).toBe(true);
    expect(await statusOf(rawDb, x)).toBe("完了");
    expect(await rankOf(rawDb, x)).toBeNull();
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });
});

describe("第8回再審査 中（subtask 908）", () => {
  test("startWork front（空き順位）: 隣の案件が先に完了してキューを離れても、確定済みの着手は失敗扱いにならない", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    // A は2位、1位は空き。X は空き順位を使って1位へ挿入される
    // （計画時の次の案件は A）。バッチ確定直後に A を完了にし
    // てキューから離れさせ、続けて X の最後のサブタスクを完了
    // すると、X の掃除ホールドは held_rank=1 のまま前後とも
    // NULL になる。従来のホールド照合は前後案件の一致を必須
    // としていたため、この配置で着手が失敗扱いになっていた。
    const a = await insertItem(rawDb, "A", { rank: 2 });
    const x = await insertItem(rawDb, "X", { rank: null });
    afterBatchOnce(async () => {
      expect(await rankOf(rawDb, x)).toBe(1);
      expect(await rankOf(rawDb, a)).toBe(2);
      await Actions.updateItem.handler(ctx, { id: a, status: "完了" });
      expect(await rankOf(rawDb, a)).toBeNull();
      const subs = await subtasksOf(rawDb, x);
      expect(subs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: subs[0]!.id, done: true });
      expect(await rankOf(rawDb, x)).toBeNull();
      const holdsInHook = await cleanupHoldOf(rawDb, x);
      expect(holdsInHook).toHaveLength(1);
      expect(holdsInHook[0]!.heldRank).toBe(1);
      expect(holdsInHook[0]!.prevItemId).toBeNull();
      expect(holdsInHook[0]!.nextItemId).toBeNull();
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    expect(res.ok).toBe(true);
    expect(await statusOf(rawDb, a)).toBe("完了");
    expect(await rankOf(rawDb, x)).toBeNull();
    const holds = await cleanupHoldOf(rawDb, x);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.reason).toBe("no_open_subtasks");
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });
});
