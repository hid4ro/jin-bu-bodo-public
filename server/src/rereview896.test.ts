// 第6回再審査（subtask 896、2026-11-21）の回帰テスト。
// 高：front 着手のバッチ確定後に最後の未完了サブタスクを完了
//   すると自動掃除が対象を待避して順位が挿入前の状態へ戻るが、
//   バッチで着地が確認できている以上、事後検証は「着地しな
//   かった」と解釈して再挿入してはいけない（掃除の待避レコー
//   ドも消してはいけない）。
// 中1：自動掃除側の復帰待ち（queue_cleanup_holds）がある案件
//   は、詳細（listItems）とサマリー（listSummary）の
//   rank_restore_pending が着手計画と同じ統合判定で立つ。
// 中2：migration 0050 の担当者照合が TS 分類と一致する
//   （「、」の後のタブは trim で消えて blocked、「ひ ろむ」の
//   途中の空白は残って future）。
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
    invocationId: "rereview896-test",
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

describe("第6回再審査 高（subtask 896）", () => {
  test("startWork front: バッチ確定後に最後のサブタスクを完了しても自動掃除の待避を取り消さない", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    const a = await insertItem(rawDb, "A", { rank: 1 });
    const x = await insertItem(rawDb, "X", { rank: null });
    // バッチ確定直後（＝事後検証の読み取り前）に、作られたばかり
    // のサブタスクを完了させる。自動掃除が X を待避し、A は
    // 1位へ戻る（順位スナップショットは挿入前の状態と一致する）。
    afterBatchOnce(async () => {
      const subs = await rawDb
        .select()
        .from(schema.subtasks)
        .where(eq(schema.subtasks.itemId, x));
      expect(subs).toHaveLength(1);
      await Actions.updateSubtask.handler(ctx, { id: subs[0]!.id, done: true });
      expect(await rankOf(rawDb, x)).toBeNull();
      expect(await rankOf(rawDb, a)).toBe(1);
      expect(await cleanupHoldOf(rawDb, x)).toHaveLength(1);
    });
    const res = await Actions.startWork.handler(ctx, {
      item_id: x, people: "Muse サブエージェント 1", title: "Xの作業", mode: "front",
    });
    // 着手自体は成功として返り、後続操作（自動掃除の待避）が
    // 作った状態がそのまま保持される。再挿入で A を押し下げ
    // たり、待避レコードを消したりしない。
    expect(res.ok).toBe(true);
    expect(await rankOf(rawDb, x)).toBeNull();
    expect(await rankOf(rawDb, a)).toBe(1);
    const holds = await cleanupHoldOf(rawDb, x);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.reason).toBe("no_open_subtasks");
    const subs = await rawDb
      .select()
      .from(schema.subtasks)
      .where(eq(schema.subtasks.itemId, x));
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });

  test("createSubtask front: バッチ確定後に最後のサブタスクを完了しても自動掃除の待避を取り消さない", async () => {
    const { ctx, rawDb, afterBatchOnce } = await makeHarness();
    const a = await insertItem(rawDb, "A", { rank: 1 });
    const x = await insertItem(rawDb, "X", { rank: null });
    afterBatchOnce(async () => {
      const subs = await rawDb
        .select()
        .from(schema.subtasks)
        .where(eq(schema.subtasks.itemId, x));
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
    expect(await rankOf(rawDb, a)).toBe(1);
    expect(await cleanupHoldOf(rawDb, x)).toHaveLength(1);
    const subs = await rawDb
      .select()
      .from(schema.subtasks)
      .where(eq(schema.subtasks.itemId, x));
    expect(subs).toHaveLength(1);
    expect(subs[0]!.done).toBe(1);
  });
});

describe("第6回再審査 中1（subtask 896）", () => {
  // 掃除の復帰待ち（restore_pending=1）の X を作る（883 の
  // makeRestorePendingX と同じ配置）：A=2位、固定L1=3位、
  // X=4位（元区間は4位のみ）、固定L2=5位。X を掃除で外した
  // 後、4位を W で埋めると X は復帰待ちになる。
  async function makeCleanupRestorePendingX(ctx: Ctx, rawDb: Db) {
    const a = await insertItem(rawDb, "A", { rank: 2 });
    await insertItem(rawDb, "固定L1", { rank: 3, rankLocked: 1 });
    const x = await insertItem(rawDb, "X", { rank: 4 });
    await insertItem(rawDb, "固定L2", { rank: 5, rankLocked: 1 });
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
    const holds = await cleanupHoldOf(rawDb, x);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.restorePending).toBe(1);
    return { a, x };
  }

  test("掃除側の復帰待ちは listSummary の rank_restore_pending に立つ", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { x } = await makeCleanupRestorePendingX(ctx, rawDb);
    const summary = await Actions.listSummary.handler(ctx, {
      now_local: "2026-11-21T17:00:00",
      now_ms: 1795249200000,
      today_start_local: "2026-11-21T00:00:00",
      today_end_local: "2026-11-21T23:59:59",
      report_seen_ms: 0,
    });
    const item = summary.items.find((i) => i.id === x)!;
    expect(item.rank).toBeNull();
    expect(item.rank_restore_pending).toBe(true);
  });

  test("掃除側の復帰待ちは listItems の rank_restore_pending にも立つ", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { x } = await makeCleanupRestorePendingX(ctx, rawDb);
    const listed = await Actions.listItems.handler(ctx, {});
    const item = listed.items.find((i) => i.id === x)!;
    expect(item.rank).toBeNull();
    expect(item.rank_restore_pending).toBe(true);
  });
});

describe("第6回再審査 中2（subtask 896、migration 0050）", () => {
  test("区切りの後のタブは trim で消えて blocked になり自動掃除しない", async () => {
    const { rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "タブ混ざりの本人担当", { rank: 1 });
    await rawDb.insert(schema.subtasks).values({
      itemId: id,
      title: "未来の本人作業",
      people: "Muse サブエージェント 1、\tオーナー",
      estStartAt: FUTURE,
    });
    expect(await rankOf(rawDb, id)).toBe(1);
    expect(await cleanupHoldOf(rawDb, id)).toHaveLength(0);
  });

  test("名前の途中の空白は残り、オーナー と一致せず only_future で待避される", async () => {
    const { rawDb } = await makeHarness();
    const id = await insertItem(rawDb, "途中空白の名前", { rank: 1 });
    await rawDb.insert(schema.subtasks).values({
      itemId: id,
      title: "未来の作業",
      people: "ひ ろむ",
      estStartAt: FUTURE,
    });
    expect(await rankOf(rawDb, id)).toBeNull();
    const holds = await cleanupHoldOf(rawDb, id);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.reason).toBe("only_future");
  });
});
