// 第7回再審査（subtask 905、2026-11-21）の回帰テスト。
// 高：front 着手が確定した直後に別操作で最後のサブタスクを完了
//   し、続けて案件自体を完了するケース。バッチで子と挿入の着地
//   が確認できている以上、事後検証は完了を不整合とみなして修復
//   UPDATE で再オープン（status を NULL へ戻す）してはいけな
//   い。後続の完了を識別し、その状態を保持する。
// 中：挿入が他の行を動かさなかった配置（空のキューへの挿入、
//   空き順位を使った挿入）では、expected と expectedAfter から
//   対象を除いた値が同じになる。スナップショット判定は
//   expected＋着地確認を afterMinus より先に評価し、自動掃除の
//   競合でも着手を失敗扱いにしない（第6回の中1・中2は解消確認
//   済みで、このファイルの対象外）。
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
    invocationId: "rereview905-test",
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

describe("第7回再審査 高（subtask 905）", () => {
  test("startWork front: バッチ確定後にサブタスクと案件自体を完了しても、事後検証が完了を再オープンしない", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    const a = await insertItem(rawDb, "A", { rank: 1 });
    const x = await insertItem(rawDb, "X", { rank: null });
    // バッチ確定直後（＝事後検証の読み取り前）に、作られたばかり
    // のサブタスクを完了し、続けて案件自体も完了する。自動掃除
    // が X を待避し、A は1位へ戻る。
    afterBatchOnce(async () => {
      const subs = await subtasksOf(rawDb, x);
      expect(subs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: subs[0]!.id, done: true });
      expect(await rankOf(rawDb, x)).toBeNull();
      await Actions.updateItem.handler(ctx, { id: x, status: "完了" });
      expect(await statusOf(rawDb, x)).toBe("完了");
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    // 着手は成功として返り、後続操作が作った完了状態がそのまま
    // 保持される。修復 UPDATE で status が NULL に戻ったり、作っ
    // たサブタスクが取り消しで消えたりしない。
    expect(res.ok).toBe(true);
    expect(await statusOf(rawDb, x)).toBe("完了");
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(1);
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });
});

describe("第7回再審査 中（subtask 905）", () => {
  test("startWork front（空のキュー）: 挿入直後に最後のサブタスクを完了しても着手は ok になる", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    const x = await insertItem(rawDb, "X", { rank: null });
    // キューは空。X は1位へ挿入され、バッチ確定直後にサブタス
    // クを完了すると自動掃除が X を待避してキューは空へ戻る。
    // expected と expectedAfter から X を除いた値はどちらも
    // [] で、判定順序が afterMinus 先行だと着手が失敗扱いに
    // なっていた配置。
    afterBatchOnce(async () => {
      expect(await rankOf(rawDb, x)).toBe(1);
      const subs = await subtasksOf(rawDb, x);
      expect(subs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: subs[0]!.id, done: true });
      expect(await rankOf(rawDb, x)).toBeNull();
      expect(await cleanupHoldOf(rawDb, x)).toHaveLength(1);
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    expect(res.ok).toBe(true);
    expect(await rankOf(rawDb, x)).toBeNull();
    const holds = await cleanupHoldOf(rawDb, x);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.reason).toBe("no_open_subtasks");
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });

  test("createSubtask front（空のキュー）: 挿入直後に最後のサブタスクを完了しても着手は成立する", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    const x = await insertItem(rawDb, "X", { rank: null });
    afterBatchOnce(async () => {
      expect(await rankOf(rawDb, x)).toBe(1);
      const subs = await subtasksOf(rawDb, x);
      expect(subs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: subs[0]!.id, done: true });
      expect(await rankOf(rawDb, x)).toBeNull();
      expect(await cleanupHoldOf(rawDb, x)).toHaveLength(1);
    });
    const res = await Actions.createSubtask.handler(ctx, {
      item_id: x, title: "Xの作業", people: "Muse サブエージェント 1",
      start_at: "2026-11-21T15:00", mode: "front",
    });
    expect(res.id).toBeGreaterThan(0);
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await cleanupHoldOf(rawDb, x)).toHaveLength(1);
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });

  test("startWork front（空き順位）: 他の案件を動かさず挿入し、直後に完了しても着手は ok になる", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    // 1位が空き、A は2位。X は空き順位を使って A を動かさず
    // 1位へ挿入される。expected と expectedAfter から X を除
    // いた値はどちらも [[A,2]] で一致する配置。さらに待避時
    // の詰め直しは区間の既存の欠番まで閉じるため、掃除後の
    // スナップショットは [[A,1]] になり、expected とも
    // afterMinus とも一致しない。判定は対象の掃除ホールド
    // （held_rank=1、前後＝なし／A）が着地の証拠になる。
    const a = await insertItem(rawDb, "A", { rank: 2 });
    const x = await insertItem(rawDb, "X", { rank: null });
    afterBatchOnce(async () => {
      expect(await rankOf(rawDb, x)).toBe(1);
      expect(await rankOf(rawDb, a)).toBe(2);
      const subs = await subtasksOf(rawDb, x);
      expect(subs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: subs[0]!.id, done: true });
      expect(await rankOf(rawDb, x)).toBeNull();
      // 待避の詰め直しで A は1位へ詰まる（掃除側の後続操作）。
      expect(await rankOf(rawDb, a)).toBe(1);
      const holdsInHook = await cleanupHoldOf(rawDb, x);
      expect(holdsInHook).toHaveLength(1);
      expect(holdsInHook[0]!.heldRank).toBe(1);
      expect(holdsInHook[0]!.prevItemId).toBeNull();
      expect(holdsInHook[0]!.nextItemId).toBe(a);
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    expect(res.ok).toBe(true);
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(1);
    const holds = await cleanupHoldOf(rawDb, x);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.reason).toBe("no_open_subtasks");
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });
});
