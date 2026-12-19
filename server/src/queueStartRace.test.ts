// 着手2モードの競合ケースの回帰テスト（2026-11-21、Codexの再レビュー
// 指摘1・2への対応）。
//
// Codexが隔離DBで再現した競合は「計画を読んでから書き込むまでの間に別の
// 操作が割り込む」形なので、ここでも同じ形を再現する：ctx.db() が返す
// drizzle DB を Proxy で包み、最初の db.batch() の直前に干渉書き込みを
// 差し込む。干渉は生の DB に対して行う（別クライアント相当）。
//
// 確認する不変条件：
// - front: 計画後に作業中になった案件より前へは入らない（再計画で後ろへ）。
// - front: 計画後に対応待ちへ変わった対象には順位を付けない。開始自体は
//   対応待ちの通常開始として成立する。
// - keep: 計画後に本人が外した順位は末尾採番で復活させない。着手は競合
//   として失敗し、作ったサブタスクも残らない。
// - createSubtask の開始経路も同じ：対応待ちへ変わった対象には順位を
//   付けず、サブタスクも作らない（競合エラー）。
//
// 2026-11-21 再々審査（subtask 869）の追加分：
// - 高1: front の挿入が0行でも、別操作が先に作った状態が expectedAfter と
//   偶然一致すると着手が成功してしまう問題。挿入がこの試行で成立した
//   証拠が無い限り、親・子は書かれず、着手全体が競合として失敗する。
// - 高2: keep の前提（順位あり）がバッチ直前に崩れた場合、失敗した着手が
//   親の start_at・更新時刻に痕跡を残さない。また順位あり案件に front を
//   指定した着手は、事後修復で先頭側挿入へ切り替わらない。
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
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });

  let interfere: (() => Promise<void>) | null = null;
  // 次のバッチで指定インデックスの結果だけを応答から欠けさせる
  // （2026-11-21、第3回再審査 高2）：挿入文の結果が欠ける場合を
  // 再現する。1回きりで、消費したら null へ戻す。
  let dropResultAt: number | null = null;
  const wrappedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "batch") {
        return async (statements: unknown) => {
          if (interfere) {
            const run = interfere;
            interfere = null;
            await run();
          }
          const results = (await (target.batch as (s: never) => Promise<unknown>)(
            statements as never,
          )) as unknown[];
          if (dropResultAt != null) {
            const idx = dropResultAt;
            dropResultAt = null;
            if (Array.isArray(results)) results[idx] = undefined;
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
    invocationId: "queue-start-race-test",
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
    interfereOnce(run: () => Promise<void>) {
      interfere = run;
    },
    dropBatchResultAtOnce(index: number) {
      dropResultAt = index;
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

async function itemState(db: Db, id: number) {
  const [row] = await db
    .select({
      rank: schema.items.rank,
      status: schema.items.status,
    })
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return row!;
}

async function subtasksOf(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.subtasks)
    .where(eq(schema.subtasks.itemId, itemId));
}

async function itemFullState(db: Db, id: number) {
  const [row] = await db
    .select({
      rank: schema.items.rank,
      status: schema.items.status,
      startAt: schema.items.startAt,
      updatedAt: schema.items.updatedAt,
      contentUpdatedAt: schema.items.contentUpdatedAt,
    })
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return row!;
}

async function activitiesOf(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.peopleActivities)
    .where(eq(schema.peopleActivities.itemId, itemId));
}

// 親の更新時刻が着手で進んでいないことの番人（高2）。干渉前の値として
// 固定の過去時刻を植えておき、着手後にそのまま残っているかを見る。
const SENTINEL = new Date("2026-11-20T00:00:00+09:00");

async function plantSentinelTimes(db: Db, id: number) {
  await db
    .update(schema.items)
    .set({ updatedAt: SENTINEL, contentUpdatedAt: SENTINEL })
    .where(eq(schema.items.id, id));
}

const PAST = "2026-11-21T10:00";

describe("着手の競合（計画→書き込みの間の割り込み）", () => {
  test("front: 計画後に1位が作業中になったら、その後ろへ入り直す", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const b = await addItem(rawDb, { title: "B", rank: 2 });
    const x = await addItem(rawDb, { title: "X" });

    // 計画時点では作業中案件なし（X は rank 1 へ入る計画）。書き込み直前に
    // A のサブタスクが開始され、A が作業中になる。
    interfereOnce(async () => {
      await rawDb.insert(schema.subtasks).values({
        itemId: a,
        title: "Aの作業",
        people: "Muse サブエージェント 2",
        startAt: PAST,
      });
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: x,
      people: "Muse サブエージェント 1",
      title: "Xの作業",
      mode: "front",
    });

    expect(res.ok).toBe(true);
    // A は作業中ブロックの先頭として rank 1 のまま。X はその直後。
    expect((await itemState(rawDb, a)).rank).toBe(1);
    expect((await itemState(rawDb, x)).rank).toBe(2);
    expect((await itemState(rawDb, b)).rank).toBe(3);
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.startAt).not.toBeNull();
  });

  test("front: 計画後に対象が対応待ちへ変わったら順位を付けず、対応待ちのまま開始する", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const x = await addItem(rawDb, { title: "X" });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ status: "対応待ち", waitingRequestId: "req-race-1" })
        .where(eq(schema.items.id, x));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: x,
      people: "Muse サブエージェント 1",
      title: "Xの作業",
      mode: "front",
    });

    expect(res.ok).toBe(true);
    expect(res.subtask_id).not.toBeNull();
    const state = await itemState(rawDb, x);
    // 対応待ちの案件に順位は付かない（待避行も作られない）。
    expect(state.rank).toBeNull();
    expect(state.status).toBe("対応待ち");
    const holds = await rawDb
      .select()
      .from(schema.waitingQueueHolds)
      .where(eq(schema.waitingQueueHolds.itemId, x));
    expect(holds).toHaveLength(0);
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.startAt).not.toBeNull();
    expect((await itemState(rawDb, a)).rank).toBe(1);
  });

  test("keep: 計画後に本人が順位を外したら末尾へ戻さず競合として失敗する", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const y = await addItem(rawDb, { title: "Y", rank: 2 });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: null })
        .where(eq(schema.items.id, y));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: y,
      people: "Muse サブエージェント 1",
      title: "Yの作業",
    });

    // 着手は競合として失敗し、本人の変更（順位なし）がそのまま残る。
    expect(res.ok).toBe(false);
    expect((await itemState(rawDb, y)).rank).toBeNull();
    expect((await itemState(rawDb, a)).rank).toBe(1);
    // 巻き戻しでサブタスクは残らない。
    expect(await subtasksOf(rawDb, y)).toHaveLength(0);
  });

  test("createSubtask: 計画後に対象が対応待ちへ変わったら順位を付けず競合エラーにする", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    await addItem(rawDb, { title: "A", rank: 1 });
    const x = await addItem(rawDb, { title: "X" });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ status: "対応待ち", waitingRequestId: "req-race-2" })
        .where(eq(schema.items.id, x));
    });

    await expect(
      Actions.createSubtask.handler(ctx, {
        item_id: x,
        title: "Xの作業",
        people: "Muse サブエージェント 1",
        start_at: "2026-11-21T15:00",
        mode: "front",
      }),
    ).rejects.toThrow();

    const state = await itemState(rawDb, x);
    expect(state.rank).toBeNull();
    expect(state.status).toBe("対応待ち");
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
  });
});

describe("再々審査 高1: 挿入が0行でも expectedAfter の一致だけで着手が通らない", () => {
  test("startWork front: バッチ直前に別操作が対象を1位へ置くと、挿入未成立として全体が失敗する", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const x = await addItem(rawDb, { title: "X" });

    // 計画は「X を1位へ挿入し A を2位へずらす」。バッチ直前の別操作が
    // 先にまったく同じ順位状態を作ると、挿入文は前提照合で0行になる
    // のに、成立後のスナップショット（expectedAfter）は偶然一致する。
    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: 1 })
        .where(eq(schema.items.id, x));
      await rawDb
        .update(schema.items)
        .set({ rank: 2 })
        .where(eq(schema.items.id, a));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: x,
      people: "Muse サブエージェント 1",
      title: "Xの作業",
      mode: "front",
    });

    // この試行の挿入は成立していないため、着手全体を競合として失敗
    // させる（別操作が作った順位はそのまま保持する）。
    expect(res.ok).toBe(false);
    expect((await itemState(rawDb, x)).rank).toBe(1);
    expect((await itemState(rawDb, a)).rank).toBe(2);
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
    expect(await activitiesOf(rawDb, x)).toHaveLength(0);
  });

  test("createSubtask front: 同じ競合ではサブタスクを作らず競合エラーにする", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const x = await addItem(rawDb, { title: "X" });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: 1 })
        .where(eq(schema.items.id, x));
      await rawDb
        .update(schema.items)
        .set({ rank: 2 })
        .where(eq(schema.items.id, a));
    });

    await expect(
      Actions.createSubtask.handler(ctx, {
        item_id: x,
        title: "Xの作業",
        people: "Muse サブエージェント 1",
        start_at: "2026-11-21T15:00",
        mode: "front",
      }),
    ).rejects.toThrow();

    expect((await itemState(rawDb, x)).rank).toBe(1);
    expect((await itemState(rawDb, a)).rank).toBe(2);
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
  });

  test("updateSubtask front: 同じ競合ではサブタスクを開始せず競合エラーにする", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const x = await addItem(rawDb, { title: "X" });
    const [sub] = await rawDb
      .insert(schema.subtasks)
      .values({ itemId: x, title: "Xの作業", people: "Muse サブエージェント 1" })
      .returning({ id: schema.subtasks.id });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: 1 })
        .where(eq(schema.items.id, x));
      await rawDb
        .update(schema.items)
        .set({ rank: 2 })
        .where(eq(schema.items.id, a));
    });

    await expect(
      Actions.updateSubtask.handler(ctx, {
        id: sub!.id,
        start_at: "2026-11-21T15:00",
        mode: "front",
      }),
    ).rejects.toThrow();

    expect((await itemState(rawDb, x)).rank).toBe(1);
    expect((await itemState(rawDb, a)).rank).toBe(2);
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.startAt).toBeNull();
  });
});

describe("再々審査 高2: keep の前提が崩れた着手は親に痕跡を残さない", () => {
  test("startWork: バッチ直前に順位を外されると、親の start_at と更新時刻が進まない", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const y = await addItem(rawDb, { title: "Y", rank: 2 });
    await plantSentinelTimes(rawDb, y);

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: null })
        .where(eq(schema.items.id, y));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: y,
      people: "Muse サブエージェント 1",
      title: "Yの作業",
    });

    expect(res.ok).toBe(false);
    const state = await itemFullState(rawDb, y);
    expect(state.rank).toBeNull();
    // 失敗した着手が親に一切残らない：開始日時も更新時刻も干渉前のまま。
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect((await itemState(rawDb, a)).rank).toBe(1);
    expect(await subtasksOf(rawDb, y)).toHaveLength(0);
    expect(await activitiesOf(rawDb, y)).toHaveLength(0);
  });

  test("startWork: 順位あり案件に front を指定しても、順位を外されたら事後修復で先頭へ入れ直さない", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const y = await addItem(rawDb, { title: "Y", rank: 2 });
    await plantSentinelTimes(rawDb, y);

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: null })
        .where(eq(schema.items.id, y));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: y,
      people: "Muse サブエージェント 1",
      title: "Yの作業",
      mode: "front",
    });

    // 当初「順位維持」と判定した着手は、修復で挿入へ切り替えない。
    // 本人が外した順位なしの状態がそのまま残り、着手は失敗する。
    expect(res.ok).toBe(false);
    const state = await itemFullState(rawDb, y);
    expect(state.rank).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect((await itemState(rawDb, a)).rank).toBe(1);
    expect(await subtasksOf(rawDb, y)).toHaveLength(0);
    expect(await activitiesOf(rawDb, y)).toHaveLength(0);
  });

  test("createSubtask: バッチ直前に順位を外されると、親の更新時刻を残さず競合エラーにする", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    await addItem(rawDb, { title: "A", rank: 1 });
    const y = await addItem(rawDb, { title: "Y", rank: 2 });
    await plantSentinelTimes(rawDb, y);

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: null })
        .where(eq(schema.items.id, y));
    });

    await expect(
      Actions.createSubtask.handler(ctx, {
        item_id: y,
        title: "Yの作業",
        people: "Muse サブエージェント 1",
        start_at: "2026-11-21T15:00",
      }),
    ).rejects.toThrow();

    const state = await itemFullState(rawDb, y);
    expect(state.rank).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect(await subtasksOf(rawDb, y)).toHaveLength(0);
  });

  test("updateSubtask: バッチ直前に順位を外されると、親の更新時刻を残さず競合エラーにする", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    await addItem(rawDb, { title: "A", rank: 1 });
    const y = await addItem(rawDb, { title: "Y", rank: 2 });
    await plantSentinelTimes(rawDb, y);
    const [sub] = await rawDb
      .insert(schema.subtasks)
      .values({ itemId: y, title: "Yの作業", people: "Muse サブエージェント 1" })
      .returning({ id: schema.subtasks.id });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: null })
        .where(eq(schema.items.id, y));
    });

    await expect(
      Actions.updateSubtask.handler(ctx, {
        id: sub!.id,
        start_at: "2026-11-21T15:00",
      }),
    ).rejects.toThrow();

    const state = await itemFullState(rawDb, y);
    expect(state.rank).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    const subs = await subtasksOf(rawDb, y);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.startAt).toBeNull();
  });
});

describe("第3回再審査 高1: 順位なしの待避・復帰待ちが直前に解除されても、失敗した着手は親に痕跡を残さない", () => {
  test("startWork: 対応待ちがバッチ直前に解除されても、親の開始日時・更新時刻は進まない", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const x = await addItem(rawDb, { title: "X" });
    await rawDb
      .update(schema.items)
      .set({ status: "対応待ち", waitingRequestId: "req-h1-1" })
      .where(eq(schema.items.id, x));
    await plantSentinelTimes(rawDb, x);

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ status: null, waitingRequestId: null })
        .where(eq(schema.items.id, x));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: x,
      people: "Muse サブエージェント 1",
      title: "Xの作業",
    });

    expect(res.ok).toBe(false);
    const state = await itemFullState(rawDb, x);
    expect(state.rank).toBeNull();
    expect(state.status).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
    expect(await activitiesOf(rawDb, x)).toHaveLength(0);
  });

  test("createSubtask: 対応待ちがバッチ直前に解除されても、親は untouched でサブタスクは作られない", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const x = await addItem(rawDb, { title: "X" });
    await rawDb
      .update(schema.items)
      .set({ status: "対応待ち", waitingRequestId: "req-h1-2" })
      .where(eq(schema.items.id, x));
    await plantSentinelTimes(rawDb, x);

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ status: null, waitingRequestId: null })
        .where(eq(schema.items.id, x));
    });

    await expect(
      Actions.createSubtask.handler(ctx, {
        item_id: x,
        title: "Xの作業",
        people: "Muse サブエージェント 1",
        start_at: "2026-11-21T15:00",
        mode: "front",
      }),
    ).rejects.toThrow();

    const state = await itemFullState(rawDb, x);
    expect(state.rank).toBeNull();
    expect(state.status).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
  });

  test("updateSubtask: 対応待ちがバッチ直前に解除されても、親・子とも untouched で競合エラーになる", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const x = await addItem(rawDb, { title: "X" });
    await rawDb
      .update(schema.items)
      .set({ status: "対応待ち", waitingRequestId: "req-h1-3" })
      .where(eq(schema.items.id, x));
    await plantSentinelTimes(rawDb, x);
    const [sub] = await rawDb
      .insert(schema.subtasks)
      .values({ itemId: x, title: "Xの作業", people: "Muse サブエージェント 1" })
      .returning({ id: schema.subtasks.id });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ status: null, waitingRequestId: null })
        .where(eq(schema.items.id, x));
    });

    await expect(
      Actions.updateSubtask.handler(ctx, {
        id: sub!.id,
        start_at: "2026-11-21T15:00",
      }),
    ).rejects.toThrow();

    const state = await itemFullState(rawDb, x);
    expect(state.rank).toBeNull();
    expect(state.status).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.startAt).toBeNull();
  });

  test("startWork: 復帰待ちがバッチ直前に解消されても、親は untouched で失敗する", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const x = await addItem(rawDb, { title: "X" });
    await rawDb.insert(schema.waitingQueueHolds).values({
      itemId: x,
      requestId: "req-h1-restore",
      heldRank: 2,
      restorePending: 1,
    });
    await plantSentinelTimes(rawDb, x);

    interfereOnce(async () => {
      await rawDb
        .update(schema.waitingQueueHolds)
        .set({ restorePending: 0 })
        .where(eq(schema.waitingQueueHolds.itemId, x));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: x,
      people: "Muse サブエージェント 1",
      title: "Xの作業",
    });

    expect(res.ok).toBe(false);
    const state = await itemFullState(rawDb, x);
    expect(state.rank).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
    expect(await activitiesOf(rawDb, x)).toHaveLength(0);
  });
});

describe("第3回再審査 高2: 挿入文の結果が欠けると、サブタスク0件でも着手成功を返さない", () => {
  test("startWork: 別操作が計画どおりの順位を保存し、挿入文の結果が欠けても ok:false になる", async () => {
    const { ctx, rawDb, interfereOnce, dropBatchResultAtOnce } =
      await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const x = await addItem(rawDb, { title: "X" });

    // 計画は X を 1 位へ入れ、A を 2 位へずらす。バッチ直前に別操作が
    // 計画どおりの順位を先に保存する（挿入文は前提照合で0行になり、
    // 親・子も0行になる）。さらに挿入文の結果だけを応答から欠け
    // させる。子の作成結果は明示的に0件だが、親の現在順位が目標
    // と一致するため、旧方式は順位の読み直しで着地と誤認し
    // ok:true・subtask_id:null を返していた。
    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: 2 })
        .where(eq(schema.items.id, a));
      await rawDb
        .update(schema.items)
        .set({ rank: 1 })
        .where(eq(schema.items.id, x));
    });
    // startWork の文順は活動文(0)・挿入(1)・子(2)・親(3)。第4回再
    // 審査 高1（2026-11-21）で子と親の順序を入れ替えた（挿入文の
    // 位置は変わらないため、結果を欠落させる対象は従来どおり1）。
    dropBatchResultAtOnce(1);

    const res = await Actions.startWork.handler(ctx, {
      item_id: x,
      people: "Muse サブエージェント 1",
      title: "Xの作業",
      mode: "front",
    });

    expect(res.ok).toBe(false);
    // 別操作が保存した順位はそのまま残る（こちらが書き換えたのではない）。
    expect((await itemState(rawDb, x)).rank).toBe(1);
    expect((await itemState(rawDb, a)).rank).toBe(2);
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
    expect(await activitiesOf(rawDb, x)).toHaveLength(0);
  });

  test("createSubtask: 同型の干渉＋結果欠落では、順位競合のエラー文面で失敗する", async () => {
    const { ctx, rawDb, interfereOnce, dropBatchResultAtOnce } =
      await makeHarness();
    const a = await addItem(rawDb, { title: "A", rank: 1 });
    const x = await addItem(rawDb, { title: "X" });
    await plantSentinelTimes(rawDb, x);

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: 2 })
        .where(eq(schema.items.id, a));
      await rawDb
        .update(schema.items)
        .set({ rank: 1 })
        .where(eq(schema.items.id, x));
    });
    // createSubtask の文順は挿入(0)・子(1)・親(2)。第4回再審査
    // 高1（2026-11-21）で子と親の順序を入れ替えた（挿入文の位置は
    // 変わらないため、結果を欠落させる対象は従来どおり0）。
    dropBatchResultAtOnce(0);

    await expect(
      Actions.createSubtask.handler(ctx, {
        item_id: x,
        title: "Xの作業",
        people: "Muse サブエージェント 1",
        start_at: "2026-11-21T15:00",
        mode: "front",
      }),
    ).rejects.toThrow("キューの順位が変わりました");

    const state = await itemFullState(rawDb, x);
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
  });
});

describe("第3回再審査 中1: keep が拒否されても、既存の活動文の更新時刻が変わらない", () => {
  test("startWork: バッチ直前に順位を外されても、活動文の行は文面・版・更新時刻すべて不変", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const y = await addItem(rawDb, { title: "Y", rank: 2 });
    await plantSentinelTimes(rawDb, y);
    await rawDb.insert(schema.peopleActivities).values({
      name: "Muse サブエージェント 1",
      activity: "前の作業",
      itemId: y,
      writeToken: "prev-token-1",
      updatedAt: SENTINEL,
    });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: null })
        .where(eq(schema.items.id, y));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: y,
      people: "Muse サブエージェント 1",
      title: "Yの作業",
    });

    expect(res.ok).toBe(false);
    const state = await itemFullState(rawDb, y);
    expect(state.rank).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect(await subtasksOf(rawDb, y)).toHaveLength(0);
    const acts = await activitiesOf(rawDb, y);
    expect(acts).toHaveLength(1);
    expect(acts[0]!.activity).toBe("前の作業");
    expect(acts[0]!.writeToken).toBe("prev-token-1");
    expect(acts[0]!.updatedAt.getTime()).toBe(SENTINEL.getTime());
  });
});

describe("第4回再審査 高1: 完了案件への front 着手で、子が作られなくても親・順位・活動文が変わらない", () => {
  test("startWork: 未完了サブタスクがない完了案件へ front で着手すると、子が1件作られ順位が残って再オープンする", async () => {
    const { ctx, rawDb } = await makeHarness();
    const x = await addItem(rawDb, { title: "X", status: "完了" });
    await plantSentinelTimes(rawDb, x);

    const res = await Actions.startWork.handler(ctx, {
      item_id: x,
      people: "Muse サブエージェント 1",
      title: "Xの作業",
      mode: "front",
    });

    // 旧順（活動文→挿入→親→子）では、親の再オープンで migration
    // 0048 の自動掃除が順位を外し、子の順位ゲートが外れて子0件に
    // なりながら ok:true・subtask_id:null を返した。文順を「挿入→
    // 子→親」へ変えた今は、子が先に作られて掃除の条件が成立せず、
    // 成功には今回の子IDが必須になる。
    expect(res.ok).toBe(true);
    expect(typeof res.subtask_id).toBe("number");
    expect(res.rank).toBe(1);
    const state = await itemFullState(rawDb, x);
    expect(state.rank).toBe(1);
    expect(state.status).toBeNull();
    expect(state.startAt).not.toBeNull();
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(res.subtask_id).toBe(subs[0]!.id);
    expect(await activitiesOf(rawDb, x)).toHaveLength(1);
  });

  test("createSubtask: 未完了サブタスクがない完了案件へ front で作ると、子が1件作られ親が再オープンする", async () => {
    const { ctx, rawDb } = await makeHarness();
    const x = await addItem(rawDb, { title: "X", status: "完了" });
    await plantSentinelTimes(rawDb, x);

    const res = await Actions.createSubtask.handler(ctx, {
      item_id: x,
      title: "Xの作業",
      people: "Muse サブエージェント 1",
      start_at: "2026-11-21T15:00",
      mode: "front",
    });

    // 旧順では子の INSERT が0行で insert returned no rows を投げ、
    // 親の再オープンと開始日時・更新時刻だけが残った。文順を「挿入
    // →子→親」へ変えた今は、子が書けなければ親も書かれず、成功時
    // は子と親の正しい前進だけが残る。
    expect(typeof res.id).toBe("number");
    const state = await itemFullState(rawDb, x);
    expect(state.rank).toBe(1);
    expect(state.status).toBeNull();
    expect(state.startAt).not.toBeNull();
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.id).toBe(res.id);
  });
});

describe("第4回再審査 高2: 待避解除と競合すると、front 指定の着手が再試行で挿入に切り替わらない", () => {
  test("startWork front: 対応待ちがバッチ直前に解除されても、挿入へ切り替わらず失敗する", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const x = await addItem(rawDb, { title: "X" });
    await rawDb
      .update(schema.items)
      .set({ status: "対応待ち", waitingRequestId: "req-h2-1" })
      .where(eq(schema.items.id, x));
    await plantSentinelTimes(rawDb, x);

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ status: null, waitingRequestId: null })
        .where(eq(schema.items.id, x));
    });

    // 第3回 高1の同型テストは mode 未指定で、再試行の計画がエラーに
    // なるため失敗していた。front 指定では再計画が挿入になり、従来
    // は着手に成功した。waiting の根拠を再試行でも照合する今は、
    // 根拠の崩壊として競合で失敗する。
    const res = await Actions.startWork.handler(ctx, {
      item_id: x,
      people: "Muse サブエージェント 1",
      title: "Xの作業",
      mode: "front",
    });

    expect(res.ok).toBe(false);
    const state = await itemFullState(rawDb, x);
    expect(state.rank).toBeNull();
    expect(state.status).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    expect(await subtasksOf(rawDb, x)).toHaveLength(0);
    expect(await activitiesOf(rawDb, x)).toHaveLength(0);
  });

  test("updateSubtask front: 対応待ちがバッチ直前に解除されても、挿入へ切り替わらず競合エラーになる", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const x = await addItem(rawDb, { title: "X" });
    await rawDb
      .update(schema.items)
      .set({ status: "対応待ち", waitingRequestId: "req-h2-2" })
      .where(eq(schema.items.id, x));
    await plantSentinelTimes(rawDb, x);
    const [sub] = await rawDb
      .insert(schema.subtasks)
      .values({ itemId: x, title: "Xの作業", people: "Muse サブエージェント 1" })
      .returning({ id: schema.subtasks.id });

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ status: null, waitingRequestId: null })
        .where(eq(schema.items.id, x));
    });

    await expect(
      Actions.updateSubtask.handler(ctx, {
        id: sub!.id,
        start_at: "2026-11-21T15:00",
        mode: "front",
      }),
    ).rejects.toThrow();

    const state = await itemFullState(rawDb, x);
    expect(state.rank).toBeNull();
    expect(state.status).toBeNull();
    expect(state.startAt).toBeNull();
    expect(state.updatedAt.getTime()).toBe(SENTINEL.getTime());
    expect(state.contentUpdatedAt?.getTime()).toBe(SENTINEL.getTime());
    const subs = await subtasksOf(rawDb, x);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.startAt).toBeNull();
  });
});

describe("第5回向け指摘5: 活動文のない案件で keep が競合しても「別操作で削除済み」と報告しない", () => {
  test("startWork: バッチ直前に順位を外されても、存在しない活動文を削除済みと報告しない", async () => {
    const { ctx, rawDb, interfereOnce } = await makeHarness();
    const y = await addItem(rawDb, { title: "Y", rank: 2 });
    await plantSentinelTimes(rawDb, y);
    // 活動文は当初から存在しない。

    interfereOnce(async () => {
      await rawDb
        .update(schema.items)
        .set({ rank: null })
        .where(eq(schema.items.id, y));
    });

    const res = await Actions.startWork.handler(ctx, {
      item_id: y,
      people: "Muse サブエージェント 1",
      title: "Yの作業",
    });

    expect(res.ok).toBe(false);
    // 条件付きの活動文 INSERT は前提ゲートで0行だった（この試行は
    // 一度も書いていない）。行の不在を「別操作で削除された」と解釈
    // してはいけない。
    const text = JSON.stringify(res);
    expect(text).not.toContain("別操作で削除済み");
    expect(text).not.toContain("削除済みでした");
    expect(await subtasksOf(rawDb, y)).toHaveLength(0);
    expect(await activitiesOf(rawDb, y)).toHaveLength(0);
  });
});
