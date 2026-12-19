// 確認だけの案件がキューに入らないことの回帰テスト（item 139
// subtask 1244、2026-11-23）。
//
// 背景：item 205（スポット修正3件の実機確認）は「本人の確認サブ
// タスクしか残っていない」案件なのにキュー（順位付き）に入って
// しまい、本人が「また俺の対応待ちしかないやつがキューに入って
// る」と指摘した。guide42 の完了時遷移（updateSubtask の完了遷
// 移・deleteSubtask）だけでは拾えない経路があったため、サブタス
// ク構成や順位が変わる書き込みの確定後にも同じヘルパー
// （moveItemToWaitingIfOnlyConfirmationsRemain）で再評価する。
//
// 固定する条件：
// - 残りの未完了サブタスクが全て waiting_role='confirmation' の
//   案件は、status「対応待ち」へ移り、順位は待避される（復帰用
//   に waiting_queue_holds へ残る）。waiting_requests には open
//   の行が1件できる（migration 0055 のトリガー）。
// - 実行可能なサブタスクが1件でも残る案件は対象外（対応待ちサブ
//   タスクを飛ばして進める既存ルールを維持）。
// - 未完了0件・すでに対応待ち／結果待ち／完了の案件は対象外。
// - 線引きは waiting_role='confirmation' のみ（people=オーナー
//   単独は対象外。guide40 subtask 738・guide42 と同じ線引き）。
// - status の変更だけの保存（対応待ちからの明示の復帰・やり直し
//   後の復帰など）は、呼び出し側の明示の意思決定として再評価
//   しない。
import { describe, expect, test } from "bun:test";
import { createClient, type InStatement } from "@libsql/client";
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

  // 並行競合の再現用（item 139 subtask 1337、Codexの7回目
  // レビュー助言）：waitingRecheckRace.test.ts と同じ方式で、
  // 後発の呼び出しが確定書き込みを実行する直前に、生の DB 側
  // で別操作を割り込ませる。後発の事前読み取りは古い状態で完
  // 了しているため、書き込み時点の照合が無ければ後発の書き込
  // みがそのまま通る。差し込み先は2モード（どちらも1回きり
  // で、干渉側の操作は ctx＝生の DB で行う）：
  // - interfereBeforeBatchOnce：db.batch の実行直前（バッチで
  //   確定する registerWaitingRecheck／
  //   setWaitingRequestAnswerMode 用）。
  // - interfereBeforeUpdateOnce：単独 UPDATE の実行（await）直
  //   前（batch を使わない publishWaitingRequest 用。UPDATE
  //   ビルダーの then で差し込む）。
  let beforeBatch: (() => Promise<void>) | null = null;
  let beforeUpdate: (() => Promise<void>) | null = null;
  const wrapUpdateBuilder = (builder: unknown): unknown => {
    const proxy = new Proxy(builder as Record<PropertyKey, unknown>, {
      get(t, p) {
        if (p === "then" && beforeUpdate) {
          return (
            onFulfilled: (value: unknown) => unknown,
            onRejected: (reason: unknown) => unknown,
          ) => {
            const run = beforeUpdate!;
            beforeUpdate = null;
            run().then(
              () =>
                (
                  t as unknown as {
                    then: (
                      f: (value: unknown) => unknown,
                      r: (reason: unknown) => unknown,
                    ) => void;
                  }
                ).then(onFulfilled, onRejected),
              onRejected,
            );
          };
        }
        const v = t[p];
        if (typeof v === "function") {
          return (...a: unknown[]) => {
            const r = (v as (...x: unknown[]) => unknown).apply(t, a);
            // drizzle の UPDATE ビルダーは .set() が新しいビル
            // ダーを返すため、戻り値のオブジェクト
            // （PromiseLike）も包み直さないと then の差し込み
            // が途中で外れる。
            return r !== null &&
              typeof r === "object" &&
              typeof (r as { then?: unknown }).then === "function" &&
              !(r instanceof Promise)
              ? wrapUpdateBuilder(r)
              : r;
          };
        }
        return v;
      },
    });
    return proxy;
  };
  const wrappedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "batch" && beforeBatch) {
        return async (...args: unknown[]) => {
          const run = beforeBatch!;
          beforeBatch = null;
          await run();
          return (
            target.batch as (...a: unknown[]) => Promise<unknown>
          )(...args);
        };
      }
      if (prop === "update" && beforeUpdate) {
        return (...args: unknown[]) => {
          const builder = (
            target.update as (...a: unknown[]) => unknown
          )(...args);
          return wrapUpdateBuilder(builder);
        };
      }
      const value = (target as unknown as Record<PropertyKey, unknown>)[
        prop
      ];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const baseCtx = {
    slug: "jin-bu-bodo",
    invocationId: "confirmation-queue-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  };
  const ctx = { ...baseCtx, db: () => rawDb } as unknown as Ctx;
  const wrappedCtx = {
    ...baseCtx,
    db: () => wrappedDb,
  } as unknown as Ctx;
  return {
    ctx,
    wrappedCtx,
    rawDb,
    interfereBeforeBatchOnce(run: () => Promise<void>) {
      beforeBatch = run;
    },
    interfereBeforeUpdateOnce(run: () => Promise<void>) {
      beforeUpdate = run;
    },
  };
}

type Db = ReturnType<typeof drizzle<typeof schema>>;

async function itemRow(db: Db, id: number) {
  const [row] = await db
    .select()
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return row!;
}

async function requestsOf(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.itemId, itemId));
}

async function holdsOf(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.waitingQueueHolds)
    .where(eq(schema.waitingQueueHolds.itemId, itemId));
}

async function subtaskRow(db: Db, id: number) {
  const [row] = await db
    .select()
    .from(schema.subtasks)
    .where(eq(schema.subtasks.id, id));
  return row!;
}

// 順位付きの案件を作る（createItem は末尾順位を自動で付けるため、
// 直接の rank 書き込みで順位をそろえる。queueCleanup.test.ts と
// 同じ作り方）。
async function createRankedItem(
  ctx: Ctx,
  db: Db,
  title: string,
  rank: number,
) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
  });
  await db
    .update(schema.items)
    .set({ rank })
    .where(eq(schema.items.id, id));
  return id;
}

// 漏れ状態の再現用に、フックを迂回してサブタスク行を直接入れる
// （アクション経由で作ると、作った時点でフックが発火して漏れ状
// 態にならないため）。write_token はアプリの書き込みと同じく固
// 有値を入れておく（updateSubtask の CAS が NULL 照合で詰まらな
// いようにする）。
async function insertSubtaskDirect(
  db: Db,
  itemId: number,
  opts: {
    title: string;
    people?: string | null;
    waitingRole?: "confirmation" | "parallel" | null;
    done?: boolean;
  },
) {
  const [row] = await db
    .insert(schema.subtasks)
    .values({
      itemId,
      title: opts.title,
      people: opts.people ?? null,
      waitingRole: opts.waitingRole ?? null,
      done: opts.done ? 1 : 0,
      writeToken: crypto.randomUUID(),
    })
    .returning({ id: schema.subtasks.id });
  return row!.id;
}

describe("確認だけの案件のキュー入り防止（item 139 subtask 1244）", () => {
  test("T1 createSubtask（通常経路）：確認だけになったら対応待ちへ移る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "確認だけの案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面で確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
    expect(item.waitingRequestId).not.toBeNull();
    // 順位は待避され、依頼は open で1件できる。
    const holds = await holdsOf(rawDb, id);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.heldRank).toBe(1);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("open");
    expect(reqs[0]!.requestId).toBe(item.waitingRequestId!);
  });

  test("T2 否定：実行可能サブタスクだけならキューに残る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "実作業だけの案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBeNull();
    expect(item.rank).toBe(1);
    expect(await requestsOf(rawDb, id)).toHaveLength(0);
  });

  test("T3 否定：確認＋実行可能が残ればキューに残る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "混ざった案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面で確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBeNull();
    expect(item.rank).toBe(1);
  });

  test("T4 createSubtask（着手経路）：開始済みの確認だけで対応待ちへ移る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "着手で確認だけの案件", 1);
    const created = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面で確認する",
      people: "オーナー",
      waiting_role: "confirmation",
      // 過去の開始時刻なので着手経路（開始済み・未完了）になる。
      start_at: "2026-11-23T10:00:00",
    });
    // 着手として確定している（開始時刻が入っている）。
    expect((await subtaskRow(rawDb, created.id)).startAt).not.toBeNull();
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
  });

  test("T5 updateSubtask：最後の未完了の waiting_role を confirmation へ変えたら対応待ちへ移る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "役割を変える案件", 1);
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.updateSubtask.handler(ctx, {
      id: sub.id,
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
  });

  test("T6 updateSubtask：確認サブタスクを再開（done 1→0）したら対応待ちへ移る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "再開する案件", 1);
    // 完了済みの確認サブタスクだけがある漏れ状態を直接作る。
    const subId = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
      done: true,
    });
    await Actions.updateSubtask.handler(ctx, { id: subId, done: false });
    expect((await subtaskRow(rawDb, subId)).done).toBe(0);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
  });

  test("T7 startWork：waiting_role=confirmation の着手で対応待ちへ移る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "着手で確認だけの案件", 1);
    const res = await Actions.startWork.handler(ctx, {
      item_id: id,
      people: "オーナー",
      title: "実画面で確認する",
      waiting_role: "confirmation",
      mode: "front",
    });
    expect(res.ok).toBe(true);
    // 応答の順位・ステータスは移行後の実状態を返す。
    expect(res.rank).toBeNull();
    expect(res.status).toBe("対応待ち");
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
  });

  test("T8 updateItem：順位だけを付けたら確認だけの案件は対応待ちへ移る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "順位を付ける案件",
      status: null,
    });
    // 順位なし・確認だけの状態を直接作る（アクション経由で確認
    // サブタスクを作ると、その時点でフックが発火するため）。
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, id));
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    await Actions.updateItem.handler(ctx, { id, rank: 1 });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
  });

  test("T9 markWaitingDone（単独依頼）：対象1件だけ完了し、他の確認が残ったら対応待ちへ移る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "単独依頼の案件", 1);
    const sub1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する（1）",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const sub2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する（2）",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: sub1,
      publish: true,
    });
    expect(created.published).toBe(true);
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-1244-t9",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(sub1);
    // 応答の status は移行後の実状態（対応待ち）を返す。
    expect(done.status).toBe("対応待ち");
    expect((await subtaskRow(rawDb, sub1)).done).toBe(1);
    expect((await subtaskRow(rawDb, sub2)).done).toBe(0);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
    // 単独依頼は resolved になり、guide42 の移行で新しい open の
    // 依頼が1件できる（計2件）。
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(2);
    expect(reqs.filter((r) => r.state === "resolved")).toHaveLength(1);
    const open = reqs.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.requestId).toBe(item.waitingRequestId!);
  });

  test("T10 掃除アクション：漏れている案件を回収し、対象外は触らない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const leakedA = await createRankedItem(ctx, rawDb, "漏れA", 1);
    await insertSubtaskDirect(rawDb, leakedA, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const leakedB = await createRankedItem(ctx, rawDb, "漏れB", 2);
    await insertSubtaskDirect(rawDb, leakedB, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const runnable = await createRankedItem(ctx, rawDb, "実作業あり", 3);
    await insertSubtaskDirect(rawDb, runnable, {
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    // 順位なし・確認だけの案件は掃除の対象外（順位が無いため）。
    const { id: unranked } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "順位なし・確認だけ",
      status: null,
    });
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, unranked));
    await insertSubtaskDirect(rawDb, unranked, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
    });

    const res = await Actions.reconcileConfirmationOnlyQueueItems.handler(
      ctx,
      {},
    );
    expect(res.ok).toBe(true);
    expect(res.moved).toBe(2);
    expect(res.item_ids.sort()).toEqual([leakedA, leakedB].sort());
    for (const leaked of [leakedA, leakedB]) {
      const item = await itemRow(rawDb, leaked);
      expect(item.status).toBe("対応待ち");
      expect(item.rank).toBeNull();
    }
    const kept = await itemRow(rawDb, runnable);
    expect(kept.status).toBeNull();
    // 漏れ2件がキューを外れた分、残りの順位は詰め直される
    // （3 → 1。待避トリガー側の既存の挙動）。
    expect(kept.rank).toBe(1);
    const keptUnranked = await itemRow(rawDb, unranked);
    expect(keptUnranked.status).toBeNull();
    expect(keptUnranked.rank).toBeNull();
    // 冪等：2回目は移すものが無い。
    const again =
      await Actions.reconcileConfirmationOnlyQueueItems.handler(ctx, {});
    expect(again.moved).toBe(0);
    expect(again.item_ids).toEqual([]);
  });

  test("T11 否定：未完了0件の案件は掃除でも移らない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "サブタスク無し", 1);
    const res =
      await Actions.reconcileConfirmationOnlyQueueItems.handler(ctx, {});
    expect(res.moved).toBe(0);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBeNull();
    expect(item.rank).toBe(1);
  });

  test("T12 否定：すでに対応待ちの案件は掃除でも触らない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "対応待ちの案件", 1);
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
    const res =
      await Actions.reconcileConfirmationOnlyQueueItems.handler(ctx, {});
    expect(res.moved).toBe(0);
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
  });

  test("T13 依頼保持：掲載済みの単独依頼がある案件は、移行で依頼ID・版・掲載をそのまま引き継ぐ", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "掲載済みの単独依頼がある案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: c1,
      publish: true,
    });
    expect(created.published).toBe(true);
    const requestId = created.request_id;
    // C1 を完了させると残りが確認だけになり、対応待ちへ移る。
    await Actions.updateSubtask.handler(ctx, { id: c1, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
    // 既存の掲載済み依頼IDを引き継ぎ、新しい依頼は作らない。
    expect(item.waitingRequestId).toBe(requestId);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs.length).toBe(1);
    expect(reqs[0]!.requestId).toBe(requestId);
    expect(reqs[0]!.state).toBe("open");
    expect(reqs[0]!.publishedAt).not.toBeNull();
    expect(reqs[0]!.targetVersion).toBe("v1");
    expect(reqs[0]!.targetSubtaskId).toBe(c1);
    // 順位の待避も残る（1位を保持）。
    const holds = await holdsOf(rawDb, id);
    expect(holds.length).toBe(1);
    expect(holds[0]!.heldRank).toBe(1);
  });

  test("T15 応答方式の保持：引き継いだ単独依頼への「済」は対象だけを完了し、他の確認には触らない（subtask 1267、再レビュー指摘1・高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "引き継いだ単独依頼へ済を押す案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c3 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する3",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // c2 だけにひもづいた掲載済みの単独依頼を作る。
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: c2,
      publish: true,
    });
    expect(created.published).toBe(true);
    const requestId = created.request_id;
    // c1 を完了させると残りが確認だけになり、対応待ちへ移る。
    // このとき単独依頼のIDが引き継がれる（T13と同じ）。
    await Actions.updateSubtask.handler(ctx, { id: c1, done: true });
    const migrated = await itemRow(rawDb, id);
    expect(migrated.status).toBe("対応待ち");
    expect(migrated.waitingRequestId).toBe(requestId);
    // 引き継いだ単独依頼へ「済」を押す。旧コード（案件のステータス
    // で legacy と判定）では c2 と c3 の両方が完了してしまった。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v1",
      operation_id: "op-1267-t15",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([c2]);
    expect((await subtaskRow(rawDb, c2)).done).toBe(1);
    // c3 には触らない。
    expect((await subtaskRow(rawDb, c3)).done).toBe(0);
    // 残りが確認だけなので対応待ちに留まる。
    expect(done.status).toBe("対応待ち");
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
    // 答えた依頼は resolved で、応答方式は standalone のまま。
    // 残りの確認に応答できるよう、新しい open の依頼が1件できる
    // （従来経路・掲載済みで、案件が参照する）。
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(2);
    const answered = reqs.find((r) => r.requestId === requestId)!;
    expect(answered.state).toBe("resolved");
    expect(answered.answerMode).toBe("standalone");
    const open = reqs.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.requestId).toBe(item.waitingRequestId!);
    expect(open[0]!.requestId).not.toBe(requestId);
    expect(open[0]!.answerMode).toBe("legacy");
    expect(open[0]!.publishedAt).not.toBeNull();
  });

  test("T16 依頼保持：差し替え後の現行依頼を、移行で閉じない（subtask 1267、再レビュー指摘2・高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "差し替え後の依頼がある案件", 1);
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      publish: true,
    });
    const oldRequestId = created.request_id;
    // 旧依頼をやり直しで解決し、新しい単独依頼を発行する（現実の
    // 操作経路で依頼を差し替える。案件はステータス null のまま）。
    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "版が変わったので作り直す",
      request_id: oldRequestId,
      target_version: "v1",
      operation_id: "op-1267-t16-redo",
    });
    expect(redo.ok).toBe(true);
    const recreated = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください（新版）",
      target_label: "進捗ボード",
      target_version: "v2",
      publish: true,
    });
    const newRequestId = recreated.request_id;
    const before = await requestsOf(rawDb, id);
    expect(
      before.find((r) => r.requestId === oldRequestId)?.state,
    ).toBe("resolved");
    expect(
      before.find((r) => r.requestId === newRequestId)?.state,
    ).toBe("open");
    // 掃除（ヘルパー経由）で対応待ちへ移す。旧コードでは、読み取り
    // と書き込みの間に新版が発行されると古いIDを親に設定し、差し
    // 替えトリガーが新版を閉じて open な依頼が無い状態になった。
    // なお、単一スレッドのテストではヘルパーの読み取りと書き込み
    // の間を止めて差し替えることはできないため、このテストは結果
    // の不変条件（差し替え後の現行 open 依頼が移行で閉じられず、
    // そのIDが親に残ること）を守るもの。競合しないこと自体は、
    // 選択を UPDATE 文の中へ入れた構造で保証する。
    const res =
      await Actions.reconcileConfirmationOnlyQueueItems.handler(ctx, {
        item_ids: [id],
      });
    expect(res.moved).toBe(1);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.waitingRequestId).toBe(newRequestId);
    const after = await requestsOf(rawDb, id);
    expect(
      after.find((r) => r.requestId === newRequestId)?.state,
    ).toBe("open");
    expect(after.filter((r) => r.state === "open")).toHaveLength(1);
  });

  test("T17 確定値の一致：初回と再送が同じ status を返す（subtask 1267、再レビュー指摘3・中）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "初回と再送の一致を見る案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する3",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: c2,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, { id: c1, done: true });
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
    const first = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-1267-t17",
    });
    expect(first.ok).toBe(true);
    expect(first.already_recorded).toBe(false);
    expect(first.status).toBe("対応待ち");
    // 初回の確定後に、別操作が親のステータスを変える：初回で発行
    // された新しい open 依頼へやり直しを押して、案件をキューへ戻
    // す（現実の操作経路。直接 status を書き換えると
    // waiting_request_id の不変条件トリガーに弾かれるため、この経
    // 路で再現する）。初回と再送が同じ確定値を返すことを確認する。
    // なお、競合の窓そのもの（バッチ確定と初回の親の読み直しの間
    // の割り込み）は単一スレッドのテストでは再現できないため、こ
    // のテストは結果の不変条件（初回＝再送）を守るもの。窓自体は、
    // 初回も記録済みの確定値を返す構造で消してある。
    const freshRequestId = (await itemRow(rawDb, id)).waitingRequestId!;
    expect(freshRequestId).not.toBe(created.request_id);
    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "初回の確定後に別操作でキューへ戻す",
      request_id: freshRequestId,
      target_version: null,
      operation_id: "op-1267-t17-redo",
    });
    expect(redo.ok).toBe(true);
    expect((await itemRow(rawDb, id)).status).toBeNull();
    // 再送は初回に確定した値を返さなければならない。
    const replayed = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-1267-t17",
    });
    expect(replayed.ok).toBe(true);
    expect(replayed.already_recorded).toBe(true);
    expect(replayed.status).toBe(first.status);
    expect(replayed.status).toBe("対応待ち");
    // 応答記録に確定時の status が残っている。
    const [op] = await rawDb
      .select()
      .from(schema.waitingOperations)
      .where(eq(schema.waitingOperations.operationId, "op-1267-t17"));
    expect(op!.resultStatusRecorded).toBe(1);
    expect(op!.resultStatus).toBe("対応待ち");
  });

  test("T18 掃除の対象指定：item_ids を渡すと承認した案件だけを掃除する（subtask 1267、運用面）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const leakedA = await createRankedItem(ctx, rawDb, "漏れA", 1);
    await insertSubtaskDirect(rawDb, leakedA, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const leakedB = await createRankedItem(ctx, rawDb, "漏れB", 2);
    await insertSubtaskDirect(rawDb, leakedB, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const res =
      await Actions.reconcileConfirmationOnlyQueueItems.handler(ctx, {
        item_ids: [leakedA],
      });
    expect(res.ok).toBe(true);
    expect(res.moved).toBe(1);
    expect(res.item_ids).toEqual([leakedA]);
    expect((await itemRow(rawDb, leakedA)).status).toBe("対応待ち");
    // 指定しなかった B は触らない（A が抜けた分、順位は 2 → 1 へ
    // 詰め直される。T10 と同じ既存の挙動）。
    const keptB = await itemRow(rawDb, leakedB);
    expect(keptB.status).toBeNull();
    expect(keptB.rank).toBe(1);
    // 対象指定なしの従来動作は変わらない（残りの漏れを回収する）。
    const again =
      await Actions.reconcileConfirmationOnlyQueueItems.handler(ctx, {});
    expect(again.moved).toBe(1);
    expect(again.item_ids).toEqual([leakedB]);
    expect((await itemRow(rawDb, leakedB)).status).toBe("対応待ち");
  });

  test("T19 やり直し：引き継いだ単独依頼へのやり直しはキューへ戻す（subtask 1267、指摘1の対称対応）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "引き継いだ単独依頼へやり直す案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する3",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: c2,
      publish: true,
    });
    const requestId = created.request_id;
    await Actions.updateSubtask.handler(ctx, { id: c1, done: true });
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
    // 引き継いだ単独依頼へ「やり直し」を押す。対象サブタスクには
    // 触らず、案件はキューへ戻る（待避していた1位へ復帰する）。
    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "まだ直っていないのでやり直し",
      request_id: requestId,
      target_version: "v1",
      operation_id: "op-1267-t19",
    });
    expect(redo.ok).toBe(true);
    expect(redo.already_recorded).toBe(false);
    expect((await subtaskRow(rawDb, c2)).done).toBe(0);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBeNull();
    expect(item.rank).toBe(1);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("resolved");
    expect(reqs[0]!.resolvedKind).toBe("redo");
  });

  test("T14 依頼保持：未掲載の単独依頼は、移行だけで掲載されない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "未掲載の単独依頼がある案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: c1,
      publish: false,
    });
    expect(created.published).toBe(false);
    const requestId = created.request_id;
    await Actions.updateSubtask.handler(ctx, { id: c1, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.rank).toBeNull();
    // 依頼IDは引き継ぐが、掲載はしない（published_at は NULL のまま）。
    expect(item.waitingRequestId).toBe(requestId);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs.length).toBe(1);
    expect(reqs[0]!.requestId).toBe(requestId);
    expect(reqs[0]!.state).toBe("open");
    expect(reqs[0]!.publishedAt).toBeNull();
    expect(reqs[0]!.targetVersion).toBe("v1");
  });

  test("T20 宙吊り解消：対象が完了済みの引き継ぎ単独依頼へ「済」を押すと、対応待ちと参照を同じ書き込みで解除する（subtask 1281、再々々レビュー指摘・中）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "対象が完了済みの単独依頼がある案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: c2,
      publish: true,
    });
    const requestId = created.request_id;
    // c1 を完了させると対応待ちへ移り、単独依頼を引き継ぐ（T15と同じ）。
    await Actions.updateSubtask.handler(ctx, { id: c1, done: true });
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
    expect((await itemRow(rawDb, id)).waitingRequestId).toBe(requestId);
    // 対象の c2 が、依頼への応答とは別の経路で先に完了してしまう
    // （フックを迂回して直接完了にする。「済」の時点で未完了ゼロ
    // の状態を作るため）。
    await rawDb
      .update(schema.subtasks)
      .set({ done: 1 })
      .where(eq(schema.subtasks.id, c2));
    // この時点で未完了はゼロ。引き継いだ単独依頼へ「済」を押す。
    // subtask 1275 の形では、消費 UPDATE の完了 CASE も後続の
    // 分岐も発火せず、解決済みの依頼を参照したまま「対応待ち」
    // に残るか、新しい依頼IDへの差し替えで本人に二度目の「済」
    // を求める形になっていた。subtask 1281 からは、未完了ゼロ
    // なら status と waiting_request_id を同じ UPDATE で解除
    // する（migration 0025 の不変条件は NEW 行全体で判定される
    // ため、この形ならトリガーを通る。本テストがその実証）。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v1",
      operation_id: "op-1281-t20",
    });
    expect(done.ok).toBe(true);
    // この応答で完了したサブタスクは無い（対象は完了済み）。
    expect(done.completed_subtask_ids).toEqual([]);
    // 親は自動完了しない（status は「完了」ではなく null）。
    // 対応待ちと解決済み依頼への参照は同じ書き込みで解除され、
    // 確定 status として null が記録・返却される。
    expect(done.status).toBeNull();
    const item = await itemRow(rawDb, id);
    expect(item.status).toBeNull();
    expect(item.waitingRequestId).toBeNull();
    // 順位は復帰しない（待避は解除と同じバッチで消え、案件は
    // キューへ戻らず順位なしのまま）。
    expect(item.rank).toBeNull();
    expect(await holdsOf(rawDb, id)).toHaveLength(0);
    // 答えた依頼は resolved で、新しい open 依頼は作られない。
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    const answered = reqs.find((r) => r.requestId === requestId)!;
    expect(answered.state).toBe("resolved");
    expect(answered.answerMode).toBe("standalone");
    expect(reqs.filter((r) => r.state === "open")).toHaveLength(0);
  });

  test("T21 宙吊り解消：対象なしの引き継ぎ単独依頼へ「済」を押しても、対応待ちと参照を同じ書き込みで解除する（subtask 1281、再々々レビュー指摘・中）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "対象なしの単独依頼がある案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // 対象サブタスクを持たない単独依頼（「済」は依頼自体の解決だけ）。
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      publish: true,
    });
    const requestId = created.request_id;
    await Actions.updateSubtask.handler(ctx, { id: c1, done: true });
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
    expect((await itemRow(rawDb, id)).waitingRequestId).toBe(requestId);
    // 残りの c2 も応答とは別の経路で先に完了し、未完了ゼロにする。
    await rawDb
      .update(schema.subtasks)
      .set({ done: 1 })
      .where(eq(schema.subtasks.id, c2));
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v1",
      operation_id: "op-1281-t21",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([]);
    // 親は自動完了せず、対応待ちと参照は同じ書き込みで解除
    // される（確定 status は null）。
    expect(done.status).toBeNull();
    const item = await itemRow(rawDb, id);
    expect(item.status).toBeNull();
    expect(item.waitingRequestId).toBeNull();
    // 順位は復帰せず、待避も残らない。
    expect(item.rank).toBeNull();
    expect(await holdsOf(rawDb, id)).toHaveLength(0);
    const reqs = await requestsOf(rawDb, id);
    // 新しい open 依頼は作られない。
    expect(reqs).toHaveLength(1);
    const answered = reqs.find((r) => r.requestId === requestId)!;
    expect(answered.state).toBe("resolved");
    expect(reqs.filter((r) => r.state === "open")).toHaveLength(0);
  });
});

// migration 0070 の埋め戻し（item 139 subtask 1275、Codexの
// 再々レビュー指摘・高）：0069 の埋め戻しは「対象サブタスクまたは
// 指示文がある行だけ standalone」で、両方ない単独依頼が legacy に
// 残った。0070 は全行を standalone へ更新してから、トリガー作成行
// だけを legacy へ戻す。ここでは migration を 0068 まで適用した
// 状態に「既存行」を旧形状で作り、0069→0070 を適用して埋め戻し
// 結果と、その後の応答の遷移が standalone と同等になることを確認
// する。
describe("migration 0070 answer_mode 埋め戻し", () => {
  async function makePhaseHarness() {
    const client = createClient({ url: ":memory:" });
    const dir = join(import.meta.dir, "../../drizzle");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const apply = async (upto: string) => {
      for (const f of files) {
        if (f <= upto) {
          await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
        }
      }
    };
    const applyAfter = async (after: string) => {
      for (const f of files) {
        if (f > after) {
          let sql = readFileSync(join(dir, f), "utf8");
          if (f.startsWith("0081_")) {
            // B1 の列追加は段階ハーネス側で先に足してあるため、
            // ここでは列追加だけを除いて適用する。
            sql = sql
              .split("--> statement-breakpoint")
              .filter(
                (part) => !part.includes("ALTER TABLE subtasks ADD COLUMN"),
              )
              .join("--> statement-breakpoint");
          }
          await client.executeMultiple(sql);
        }
      }
    };
    await apply("0068_waiting_done_result_status.sql");
    // B1（migration 0081）で subtasks へ足した列（last_signal_at
    // ／stage／suspend_reason／est_source）も現行スキーマが前提と
    // するため、列だけ先に足しておく。0081 本体の先行適用はでき
    // ない（後段テーブルのトリガーを含むため）。
    await client.executeMultiple(`
      ALTER TABLE subtasks ADD COLUMN last_signal_at integer;
      ALTER TABLE subtasks ADD COLUMN stage text NOT NULL DEFAULT 'todo';
      ALTER TABLE subtasks ADD COLUMN suspend_reason text;
      ALTER TABLE subtasks ADD COLUMN est_source text;
    `);
    const rawDb = drizzle(client, { schema });
    const ctx = {
      db: () => rawDb,
      slug: "jin-bu-bodo",
      invocationId: "migration-0070-test",
      spaceDir: "/tmp",
      blobs: undefined,
      invalidateQueries: () => {},
      agent: { spawnTask: async () => {} },
      executePrivileged: async () => {
        throw new Error("privileged unavailable in tests");
      },
    } as unknown as Ctx;
    return { ctx, rawDb, client, applyAfter };
  }

  test("T22 埋め戻し：対象も指示文もない既存の単独依頼が standalone になり、応答も standalone と同等に遷移する", async () => {
    const { ctx, rawDb, client, applyAfter } = await makePhaseHarness();
    // 0069 より前の状態に案件と確認サブタスクを2件作る（answer_mode
    // 列はまだ無い。作成は現行アクション経由でよい：列が無い間は
    // アクションの answerMode 指定は drizzle の値に含まれない範囲
    // で無視されずに済むよう、行は SQL で直接作り直す下記の依頼
    // 部分だけが対象）。
    const id = await createRankedItem(ctx, rawDb, "埋め戻し対象の単独依頼がある案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // 既存の単独依頼を旧形状で直接作る：対象サブタスクなし・指示文
    // なし・掲載済み（0069 の (a)(b) のどちらにも当たらず legacy に
    // 残ったパターン）。created_at = updated_at = published_at は
    // 旧 createWaitingRequest（publish: true）が同じ now を入れて
    // いた形状の再現で、トリガー作成行のプロファイルとも重なるが、
    // 案件は対応待ちではなく案件からも参照されていないため、
    // 0070 の (a)(b) には当たらない。
    const ts = 1795000000000;
    await client.execute({
      sql: "INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at) VALUES (?, ?, 'confirmation', 'open', ?, ?, ?)",
      args: [id, "req-1275-t22-standalone", ts, ts, ts],
    });
    // 従来経路の既存依頼も作る：対応待ちの案件が参照する依頼は、
    // 案件の作成（status='対応待ち'＋waiting_request_id）でトリガー
    // が行を作る。
    const legacyId = await createRankedItem(ctx, rawDb, "埋め戻し対象の従来依頼がある案件", 2);
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1275-t22-legacy' WHERE id = ?",
      args: [legacyId],
    });
    // この時点ではトリガーが従来経路の行を作っているはず
    // （answer_mode 列がまだ無いため、参照は生 SQL で行う）。
    const before = await client.execute({
      sql: "SELECT request_id FROM waiting_requests WHERE item_id = ?",
      args: [legacyId],
    });
    expect(before.rows).toHaveLength(1);
    expect(before.rows[0]!.request_id).toBe("req-1275-t22-legacy");
    // 0069 → 0070 を適用する。
    await applyAfter("0068_waiting_done_result_status.sql");
    // 単独依頼は standalone、従来依頼は legacy に埋め戻される。
    const standaloneReqs = await requestsOf(rawDb, id);
    expect(standaloneReqs).toHaveLength(1);
    expect(standaloneReqs[0]!.answerMode).toBe("standalone");
    const legacyReqs = await requestsOf(rawDb, legacyId);
    expect(legacyReqs).toHaveLength(1);
    expect(legacyReqs[0]!.answerMode).toBe("legacy");
    // 移行時点の方式を検証した後、現行の応答に必要な個別判定を記録する。
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: "req-1275-t22-standalone",
      answer_mode: "standalone",
    });
    // 埋め戻した単独依頼へ「済」を押す：standalone と同等に、依頼
    // 自体の解決だけでサブタスクは完了せず、残りが確認だけなの
    // で対応待ちへ移る（legacy なら c1・c2 の両方が完了して
    // しまう）。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: "req-1275-t22-standalone",
      target_version: null,
      operation_id: "op-1275-t22",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([]);
    expect((await subtaskRow(rawDb, c1)).done).toBe(0);
    expect((await subtaskRow(rawDb, c2)).done).toBe(0);
    expect(done.status).toBe("対応待ち");
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    // 残りの確認に応答できるよう、新しい従来経路の依頼ができて
    // 案件が参照する。
    const reqs = await requestsOf(rawDb, id);
    const open = reqs.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.requestId).toBe(item.waitingRequestId!);
    expect(open[0]!.answerMode).toBe("legacy");
  });
});

// migration 0071 の埋め戻し是正（item 139 subtask 1281、Codex
// の再々々レビュー指摘・高）：0070 の (a) は案件が参照する
// 依頼を無条件で legacy へ戻すため、0069 適用後に単独依頼を
// 引き継いだデータ（answer_mode に 'standalone' と記録済み）
// まで上書きした。(b) の属性プロファイルも、参照先が閉じて
// いて別の単独依頼だけが open な状態を誤分類した。0071 は
// 作成経路を確認できる情報（直接作成の経路だけが書く属性、
// 掲載の生まれ方）を優先して再判定する。ここでは migration
// を 0069 まで適用した状態に 0069 適用後の形状のデータを作
// り、0070→0071 を適用して是正結果を確認する。
describe("migration 0071 answer_mode 埋め戻し是正", () => {
  async function makePhaseHarness() {
    const client = createClient({ url: ":memory:" });
    const dir = join(import.meta.dir, "../../drizzle");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const apply = async (upto: string) => {
      for (const f of files) {
        if (f <= upto) {
          await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
        }
      }
    };
    const applyAfter = async (after: string) => {
      for (const f of files) {
        if (f > after) {
          let sql = readFileSync(join(dir, f), "utf8");
          if (f.startsWith("0081_")) {
            // B1 の列追加は段階ハーネス側で先に足してあるため、
            // ここでは列追加だけを除いて適用する。
            sql = sql
              .split("--> statement-breakpoint")
              .filter(
                (part) => !part.includes("ALTER TABLE subtasks ADD COLUMN"),
              )
              .join("--> statement-breakpoint");
          }
          await client.executeMultiple(sql);
        }
      }
    };
    await apply("0069_waiting_request_answer_mode.sql");
    // B1（migration 0081）で subtasks へ足した列（last_signal_at
    // ／stage／suspend_reason／est_source）も現行スキーマが前提と
    // するため、列だけ先に足しておく。0081 本体の先行適用はでき
    // ない（後段テーブルのトリガーを含むため）。
    await client.executeMultiple(`
      ALTER TABLE subtasks ADD COLUMN last_signal_at integer;
      ALTER TABLE subtasks ADD COLUMN stage text NOT NULL DEFAULT 'todo';
      ALTER TABLE subtasks ADD COLUMN suspend_reason text;
      ALTER TABLE subtasks ADD COLUMN est_source text;
    `);
    const rawDb = drizzle(client, { schema });
    const ctx = {
      db: () => rawDb,
      slug: "jin-bu-bodo",
      invocationId: "migration-0071-test",
      spaceDir: "/tmp",
      blobs: undefined,
      invalidateQueries: () => {},
      agent: { spawnTask: async () => {} },
      executePrivileged: async () => {
        throw new Error("privileged unavailable in tests");
      },
    } as unknown as Ctx;
    return { ctx, rawDb, client, applyAfter };
  }

  test("T23 埋め戻し是正：0069適用後に引き継いだ standalone が 0070→0071 後も維持され、応答も対象だけを完了する", async () => {
    const { ctx, rawDb, client, applyAfter } = await makePhaseHarness();
    const id = await createRankedItem(ctx, rawDb, "引き継ぎ済み単独依頼がある案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // 0069 適用後の形状の単独依頼：createWaitingRequest が
    // answer_mode='standalone' を記録して作った行（指示文・
    // 対象版・対象サブタスクを持つ、掲載済み）。
    const ts = 1795000000000;
    await client.execute({
      sql: "INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at, instruction, target_label, target_version, target_subtask_id, answer_mode) VALUES (?, 'req-1281-t23-standalone', 'confirmation', 'open', ?, ?, ?, '実画面を確認してください', '進捗ボード', 'v1', ?, 'standalone')",
      args: [id, ts, ts, ts, c2],
    });
    // 引き継ぎ：案件が対応待ちへ移り、この単独依頼を参照する
    // （差し替えトリガーは INSERT OR IGNORE のため、行の
    // answer_mode と属性はそのまま残る）。
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1281-t23-standalone' WHERE id = ?",
      args: [id],
    });
    // 対照：従来経路の依頼はトリガーが作る（answer_mode は
    // DEFAULT の 'legacy'、属性なし、参照あり）。
    const legacyId = await createRankedItem(ctx, rawDb, "従来依頼がある案件", 2);
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1281-t23-legacy' WHERE id = ?",
      args: [legacyId],
    });
    // 0070 → 0071 を適用する。0070 の (a) は引き継いだ単独
    // 依頼を legacy へ上書きするが、0071 が作成経路の情報
    // （直接作成だけが書く属性）から standalone へ戻す。
    await applyAfter("0069_waiting_request_answer_mode.sql");
    const standaloneReqs = await requestsOf(rawDb, id);
    expect(standaloneReqs).toHaveLength(1);
    expect(standaloneReqs[0]!.answerMode).toBe("standalone");
    const legacyReqs = await requestsOf(rawDb, legacyId);
    expect(legacyReqs).toHaveLength(1);
    expect(legacyReqs[0]!.answerMode).toBe("legacy");
    // 是正した単独依頼へ「済」を押す：standalone と同等に、
    // ひもづいた c2 だけが完了し、c1 には触らない（legacy に
    // 誤分類されたままだと c1 まで完了してしまう）。残りの
    // 確認があるため、案件は対応待ちのまま新しい従来経路の
    // 依頼を参照する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: "req-1281-t23-standalone",
      target_version: "v1",
      operation_id: "op-1281-t23",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([c2]);
    expect((await subtaskRow(rawDb, c1)).done).toBe(0);
    expect((await subtaskRow(rawDb, c2)).done).toBe(1);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.waitingRequestId).not.toBe("req-1281-t23-standalone");
    const reqs = await requestsOf(rawDb, id);
    const open = reqs.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.requestId).toBe(item.waitingRequestId!);
    expect(open[0]!.answerMode).toBe("legacy");
  });

  test("T24 埋め戻し是正：親の参照先が閉じていて別の単独依頼だけが open な場合に誤分類しない", async () => {
    const { ctx, rawDb, client, applyAfter } = await makePhaseHarness();
    const id = await createRankedItem(ctx, rawDb, "参照先が閉じて単独依頼だけが open な案件", 1);
    const ts = 1795000000000;
    // 従来経路の依頼をトリガーに作らせ、案件が参照した状態に
    // する。
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1281-t24-ref' WHERE id = ?",
      args: [id],
    });
    // その参照先を閉じる（案件は閉じた依頼を参照したまま。
    // subtask 1281 の是正前は、この状態でもう一方の open 行が
    // 0070 の (b) で誤分類された）。
    await client.execute({
      sql: "UPDATE waiting_requests SET state = 'closed', resolved_at = ?, updated_at = ? WHERE request_id = 'req-1281-t24-ref'",
      args: [ts + 1000, ts + 1000],
    });
    // 別の単独依頼だけが open：属性なし・掲載済みで生まれた
    // 形状（0070 の (b) のプロファイルに完全に一致する）。
    // 0069 適用後の作成なので answer_mode は 'standalone' と
    // 記録されている。
    await client.execute({
      sql: "INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at, answer_mode) VALUES (?, 'req-1281-t24-open', 'confirmation', 'open', ?, ?, ?, 'standalone')",
      args: [id, ts, ts, ts],
    });
    // 0070 → 0071 を適用する。0070 の (b) は案件が対応待ちで
    // あることだけでこの open 行を legacy へ倒すが、0071 は
    // 「案件が現在参照している行」ではないため standalone に
    // 戻す（トリガー作成行は open の間は必ず参照されるため、
    // 参照されていない open 行はトリガー作成行ではあり得
    // ない）。
    await applyAfter("0069_waiting_request_answer_mode.sql");
    const reqs = await requestsOf(rawDb, id);
    const open = reqs.find((r) => r.requestId === "req-1281-t24-open")!;
    expect(open.state).toBe("open");
    expect(open.answerMode).toBe("standalone");
  });
});

// migration 0072 の是正（item 139 subtask 1285、Codexの
// 再々々々レビュー指摘・高）：0070／0071 はどちらも全行を
// いったん standalone へ倒してから戻す再判定で、作成時に記録
// された answer_mode を捨て、掲載・取り下げで変わる列
// （published_at／updated_at）を証拠にしたため、両方向の誤
// 分類が残った。0072 は記録された値を正とし、作成経路の証拠
// （直接作成だけが書く属性／参照されていない open 行／順位の
// 待避の作成時刻と依頼の作成時刻の関係）で誤りと証明できる
// open 行だけを直す。証拠の無い曖昧な行は書き換えず、
// listAmbiguousWaitingRequestModes の棚卸しと
// setWaitingRequestAnswerMode の個別判定へ回す。
describe("migration 0072 answer_mode 作成経路の証拠による是正", () => {
  async function makePhaseHarness() {
    const client = createClient({ url: ":memory:" });
    const dir = join(import.meta.dir, "../../drizzle");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const apply = async (upto: string) => {
      for (const f of files) {
        if (f <= upto) {
          await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
        }
      }
    };
    const applyRange = async (after: string, upto: string) => {
      for (const f of files) {
        if (f > after && f <= upto) {
          await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
        }
      }
    };
    await apply("0069_waiting_request_answer_mode.sql");
    // subtask 1328：0074（instruction_auto 列）は現行コード
    // （drizzle スキーマ）が前提とする追加列で、検証対象の
    // migration は参照しない。本番では全 migration が適用さ
    // れてから新コードが動くため、段階適用の検証を妨げない
    // よう、ここで先に適用しておく（範囲適用の上限は 0073
    // のため二重適用にはならない）。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0074_waiting_request_instruction_auto.sql"),
        "utf8",
      ),
    );
    // 0075（questions／answers 列）も現行スキーマが前提とする
    // 追加列のため、0074 と同じく先に適用しておく。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0075_add_waiting_request_questions_and_answers.sql"),
        "utf8",
      ),
    );
    // 0078（dedup_key 列、第1ゲーム最終仕様 項目2、subtask
    // 2146）も現行スキーマが前提とする追加列のため、0074・
    // 0075 と同じく先に適用しておく（範囲適用の上限は 0073
    // のため二重適用にはならない）。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0078_waiting_request_dedup_key.sql"),
        "utf8",
      ),
    );
    // B1（migration 0081）で subtasks へ足した列（last_signal_at
    // ／stage／suspend_reason／est_source）も現行スキーマが前提と
    // するため、列だけ先に足しておく。0081 本体の先行適用はでき
    // ない（後段テーブルのトリガーを含むため）。
    await client.executeMultiple(`
      ALTER TABLE subtasks ADD COLUMN last_signal_at integer;
      ALTER TABLE subtasks ADD COLUMN stage text NOT NULL DEFAULT 'todo';
      ALTER TABLE subtasks ADD COLUMN suspend_reason text;
      ALTER TABLE subtasks ADD COLUMN est_source text;
    `);
    const rawDb = drizzle(client, { schema });
    const ctx = {
      db: () => rawDb,
      slug: "jin-bu-bodo",
      invocationId: "migration-0072-test",
      spaceDir: "/tmp",
      blobs: undefined,
      invalidateQueries: () => {},
      agent: { spawnTask: async () => {} },
      executePrivileged: async () => {
        throw new Error("privileged unavailable in tests");
      },
    } as unknown as Ctx;
    return { ctx, rawDb, client, applyRange };
  }

  test("T25 属性なし引き継ぎ済み単独依頼：0070→0071 で legacy に倒れても 0072 が standalone に戻し、応答も対象だけに効く", async () => {
    const { ctx, rawDb, client, applyRange } = await makePhaseHarness();
    const id = await createRankedItem(ctx, rawDb, "属性なし単独依頼を引き継いだ案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // 0069 適用後の形状の単独依頼：createWaitingRequest
    // （publish: true、属性なし）が answer_mode='standalone'
    // を記録して作った行。出生プロファイルはトリガー作成行と
    // 完全に重なる（属性なし・published_at = created_at =
    // updated_at）。
    const ts = 1795000000000;
    await client.execute({
      sql: "INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at, answer_mode) VALUES (?, 'req-1285-t25-standalone', 'confirmation', 'open', ?, ?, ?, 'standalone')",
      args: [id, ts, ts, ts],
    });
    // 引き継ぎ：案件が対応待ちへ移り、この単独依頼を参照する
    // （入場の書き込みで順位の待避ができ、待避はこの依頼IDと
    // 入場時刻＝実時刻を記録する。依頼の作成時刻 ts は入場よ
    // り明確に前）。
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1285-t25-standalone' WHERE id = ?",
      args: [id],
    });
    const holds = await holdsOf(rawDb, id);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.requestId).toBe("req-1285-t25-standalone");
    expect(holds[0]!.createdAt.getTime()).toBeGreaterThan(ts + 1000);
    // 0070 → 0071 を適用すると、記録済みの standalone が
    // 出生プロファイルと参照だけで legacy へ倒れる（是正前の
    // 誤分類を固定する）。
    await applyRange(
      "0069_waiting_request_answer_mode.sql",
      "0071_waiting_request_answer_mode_backfill_fix.sql",
    );
    const broken = await requestsOf(rawDb, id);
    expect(broken).toHaveLength(1);
    expect(broken[0]!.answerMode).toBe("legacy");
    // 0072：待避の作成時刻が依頼の作成時刻より明確に後＝依頼
    // は入場より前に作られていた直接作成の引き継ぎと証明で
    // き、standalone に戻る。
    await applyRange(
      "0071_waiting_request_answer_mode_backfill_fix.sql",
      "0072_waiting_request_answer_mode_provenance_fix.sql",
    );
    const fixed = await requestsOf(rawDb, id);
    expect(fixed).toHaveLength(1);
    expect(fixed[0]!.answerMode).toBe("standalone");
    await applyRange(
      "0072_waiting_request_answer_mode_provenance_fix.sql",
      "0073_waiting_request_answer_mode_evidence_scope.sql",
    );
    // 移行時点の方式を検証した後、現行の応答に必要な個別判定を記録する。
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: "req-1285-t25-standalone",
      answer_mode: "standalone",
    });
    // 是正した単独依頼へ「済」を押す：standalone と同等に、
    // 依頼自体の解決だけでサブタスクは完了しない（legacy の
    // ままだと c1・c2 の両方が完了してしまう）。残りの確認
    // があるため、案件は対応待ちのまま新しい従来経路の依頼
    // を参照する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: "req-1285-t25-standalone",
      target_version: null,
      operation_id: "op-1285-t25",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([]);
    expect((await subtaskRow(rawDb, c1)).done).toBe(0);
    expect((await subtaskRow(rawDb, c2)).done).toBe(0);
    expect(done.status).toBe("対応待ち");
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    const open = reqs.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.requestId).toBe(item.waitingRequestId!);
    expect(open[0]!.answerMode).toBe("legacy");
  });

  test("T26 取り下げ→再掲載した従来依頼：0071 で standalone に残っても 0072 が legacy に戻し、再掲載後の「済」が確認サブタスクを完了する", async () => {
    const { ctx, rawDb, client, applyRange } = await makePhaseHarness();
    const id = await createRankedItem(ctx, rawDb, "取り下げと再掲載をした従来依頼の案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // 従来経路の依頼をトリガーに作らせる（answer_mode は
    // DEFAULT の 'legacy'、掲載済みで出生）。入場の書き込み
    // で順位の待避もできる。
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1285-t26-legacy' WHERE id = ?",
      args: [id],
    });
    const born = (await requestsOf(rawDb, id))[0]!;
    expect(born.answerMode).toBe("legacy");
    expect(born.publishedAt!.getTime()).toBe(born.createdAt.getTime());
    const holds = await holdsOf(rawDb, id);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.requestId).toBe("req-1285-t26-legacy");
    // 待避の作成時刻（秒精度）と依頼の作成時刻は同一ウィンド
    // ウ（±1000ms）に入る＝入場の書き込みで生まれた行、と
    // いう 0072 の証拠の前提を固定する。
    expect(
      Math.abs(holds[0]!.createdAt.getTime() - born.createdAt.getTime()),
    ).toBeLessThanOrEqual(1000);
    // 取り下げ→再掲載（実アクション経由）：published_at が
    // NULL を経て出生と異なる時刻になり、0071 の戻し条件
    // （published_at = created_at = updated_at）から外れる。
    await Actions.unpublishWaitingRequest.handler(ctx, {
      item_id: id,
      request_id: "req-1285-t26-legacy",
    });
    await Actions.publishWaitingRequest.handler(ctx, {
      item_id: id,
      request_id: "req-1285-t26-legacy",
    });
    const republished = (await requestsOf(rawDb, id))[0]!;
    expect(republished.publishedAt).not.toBeNull();
    expect(
      republished.publishedAt!.getTime() ===
        republished.createdAt.getTime() &&
        republished.createdAt.getTime() ===
          republished.updatedAt.getTime(),
    ).toBe(false);
    // 0070 は参照だけで legacy へ戻す（この行については正し
    // い）が、0071 は全行を standalone へ倒してから出生プロ
    // ファイルで戻すため、この行は standalone に残る（是正
    // 前の誤分類を固定する）。
    await applyRange(
      "0069_waiting_request_answer_mode.sql",
      "0070_waiting_request_answer_mode_backfill.sql",
    );
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("legacy");
    await applyRange(
      "0070_waiting_request_answer_mode_backfill.sql",
      "0071_waiting_request_answer_mode_backfill_fix.sql",
    );
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("standalone");
    // 0072：待避の作成時刻が出生と同一ウィンドウ＝入場の書
    // き込みで生まれたトリガー作成行と証明でき、掲載状態に
    // 関係なく legacy に戻る。
    await applyRange(
      "0071_waiting_request_answer_mode_backfill_fix.sql",
      "0072_waiting_request_answer_mode_provenance_fix.sql",
    );
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("legacy");
    await applyRange(
      "0072_waiting_request_answer_mode_provenance_fix.sql",
      "0073_waiting_request_answer_mode_evidence_scope.sql",
    );
    // 移行時点の方式を検証した後、現行の応答に必要な個別判定を記録する。
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: "req-1285-t26-legacy",
      answer_mode: "legacy",
    });
    // 再掲載後の「済」は legacy と同等に、案件の確認サブタ
    // スクを両方完了し、残りが無いため案件自体も完了する
    // （standalone のままだと依頼だけが解決し、確認は完了せ
    // ず追加の依頼が出てしまう）。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: "req-1285-t26-legacy",
      target_version: null,
      operation_id: "op-1285-t26",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toHaveLength(2);
    expect(new Set(done.completed_subtask_ids)).toEqual(new Set([c1, c2]));
    expect((await subtaskRow(rawDb, c1)).done).toBe(1);
    expect((await subtaskRow(rawDb, c2)).done).toBe(1);
    expect(done.status).toBe("完了");
    expect((await itemRow(rawDb, id)).status).toBe("完了");
  });

  test("T27 曖昧な open 依頼は 0072 が書き換えず、棚卸しに出て個別判定で反映できる", async () => {
    const { ctx, rawDb, client, applyRange } = await makePhaseHarness();
    // 曖昧な行：順位なし（待避が作られない）で対応待ちへ入っ
    // た案件が参照する、属性なしの単独依頼。待避の時刻証拠が
    // 無く、0072 は証明できないため書き換えない。
    const { id: ambId } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "待避が作られない曖昧な案件",
      status: null,
    });
    await rawDb
      .update(schema.items)
      .set({ rank: null })
      .where(eq(schema.items.id, ambId));
    const ts = 1795000000000;
    await client.execute({
      sql: "INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at, answer_mode) VALUES (?, 'req-1285-t27-ambiguous', 'confirmation', 'open', ?, ?, ?, 'standalone')",
      args: [ambId, ts, ts, ts],
    });
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1285-t27-ambiguous' WHERE id = ?",
      args: [ambId],
    });
    expect(await holdsOf(rawDb, ambId)).toHaveLength(0);
    // 対照：待避の時刻証拠がある従来依頼は 0072 で legacy に
    // 確定し、棚卸しには出ない。
    const legacyId = await createRankedItem(ctx, rawDb, "待避の証拠がある従来依頼の案件", 2);
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1285-t27-legacy' WHERE id = ?",
      args: [legacyId],
    });
    // 全 migration（0070→0072）を適用する。曖昧な行は
    // 0070／0071 の再判定で legacy へ倒れるが、0072 は証拠が
    // 無いため書き換えず、そのまま棚卸しの対象になる。
    await applyRange(
      "0069_waiting_request_answer_mode.sql",
      "0072_waiting_request_answer_mode_provenance_fix.sql",
    );
    const ambReq = (await requestsOf(rawDb, ambId))[0]!;
    expect(ambReq.answerMode).toBe("legacy");
    expect((await requestsOf(rawDb, legacyId))[0]!.answerMode).toBe("legacy");
    // 0073 を適用する（subtask 1289：(b)(c) の証拠を撤回し、
    // 棚卸しの定義を是正条件と一致させる）。0073 はどちらの
    // 行も書き換えない。
    await applyRange(
      "0072_waiting_request_answer_mode_provenance_fix.sql",
      "0073_waiting_request_answer_mode_evidence_scope.sql",
    );
    expect((await requestsOf(rawDb, ambId))[0]!.answerMode).toBe("legacy");
    expect((await requestsOf(rawDb, legacyId))[0]!.answerMode).toBe(
      "legacy",
    );
    // 棚卸し：新しい定義では、属性なしの open 行は待避の時
    // 刻証拠があっても出る（証拠として撤回したため）。曖昧
    // な行と、待避の証拠がある従来依頼の、両方が案件・依頼
    // IDつきで出る。
    const list = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list.ok).toBe(true);
    expect(list.ambiguous).toHaveLength(2);
    const ambEntry = list.ambiguous.find(
      (a) => a.request_id === "req-1285-t27-ambiguous",
    )!;
    expect(ambEntry.item_id).toBe(ambId);
    expect(ambEntry.answer_mode).toBe("legacy");
    expect(ambEntry.hold_request_id).toBeNull();
    const legacyEntry = list.ambiguous.find(
      (a) => a.request_id === "req-1285-t27-legacy",
    )!;
    expect(legacyEntry.item_id).toBe(legacyId);
    expect(legacyEntry.hold_request_id).toBe("req-1285-t27-legacy");
    // 個別判定の反映：standalone と判定して設定すると、行の
    // 方式が変わり、棚卸しから消える（従来依頼の方は残る）。
    const set = await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: ambId,
      request_id: "req-1285-t27-ambiguous",
      answer_mode: "standalone",
    });
    expect(set.ok).toBe(true);
    expect(set.already).toBe(false);
    expect((await requestsOf(rawDb, ambId))[0]!.answerMode).toBe(
      "standalone",
    );
    const list2 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list2.ambiguous).toHaveLength(1);
    expect(list2.ambiguous[0]!.request_id).toBe("req-1285-t27-legacy");
    // 冪等：同じ方式の再設定は already=true で何も変えない。
    const setAgain = await Actions.setWaitingRequestAnswerMode.handler(
      ctx,
      {
        item_id: ambId,
        request_id: "req-1285-t27-ambiguous",
        answer_mode: "standalone",
      },
    );
    expect(setAgain.already).toBe(true);
    // 従来依頼の方も、現在値のまま（legacy）で判定を記録す
    // ると棚卸しから消える。
    const setLegacy = await Actions.setWaitingRequestAnswerMode.handler(
      ctx,
      {
        item_id: legacyId,
        request_id: "req-1285-t27-legacy",
        answer_mode: "legacy",
      },
    );
    expect(setLegacy.already).toBe(true);
    const list3 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list3.ambiguous).toHaveLength(0);
  });
});

// migration 0073 の証拠範囲の見直し（item 139 subtask 1289、
// Codexの再々々々々レビュー指摘・高2件・中1件）：
// 0072 の証拠のうち (c) 待避の作成時刻との関係と (b) 参照さ
// れていない open 行は、実コードの検証で証明にならないこと
// が分かった。待避の作成時刻は依頼の作成時刻ではなく順位が
// 待避された時刻で、入場時に進められるサブタスクが残って
// いた案件ではトリガー作成行でも待避が明確に後に作られ、
// 作られた直後に引き継がれた単独依頼では同一ウィンドウに
// 入る。参照の解除と行の解決・終了が常に対だという前提
// も、データへの証明にはならない。0073 は (a) 直接作成だけ
// が書く属性だけを証拠として残し、(b)(c) の対象だった行は
// 書き換えず、棚卸しの定義を是正条件と一致させて（属性な
// しの open 行は参照の有無・待避の有無によらず、0073 適用
// 時点の既存行だけ）個別判定へ回す。あわせて、
// setWaitingRequestAnswerMode が判定記録テーブルへ記録す
// ることは実装の再確認で事実と分かったため（Codexの指摘は
// 実リポジトリに無いファイルの読み違い）、T30 で記録その
// ものを assert する。
describe("migration 0073 answer_mode 証拠範囲の見直し", () => {
  async function makePhaseHarness() {
    const client = createClient({ url: ":memory:" });
    const dir = join(import.meta.dir, "../../drizzle");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const apply = async (upto: string) => {
      for (const f of files) {
        if (f <= upto) {
          await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
        }
      }
    };
    const applyRange = async (after: string, upto: string) => {
      for (const f of files) {
        if (f > after && f <= upto) {
          await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
        }
      }
    };
    await apply("0069_waiting_request_answer_mode.sql");
    // subtask 1328：0074（instruction_auto 列）は現行コード
    // （drizzle スキーマ）が前提とする追加列で、検証対象の
    // migration は参照しない。本番では全 migration が適用さ
    // れてから新コードが動くため、段階適用の検証を妨げない
    // よう、ここで先に適用しておく（範囲適用の上限は 0073
    // のため二重適用にはならない）。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0074_waiting_request_instruction_auto.sql"),
        "utf8",
      ),
    );
    // 0075（questions／answers 列）も現行スキーマが前提とする
    // 追加列のため、0074 と同じく先に適用しておく。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0075_add_waiting_request_questions_and_answers.sql"),
        "utf8",
      ),
    );
    // 0078（dedup_key 列、第1ゲーム最終仕様 項目2、subtask
    // 2146）も現行スキーマが前提とする追加列のため、0074・
    // 0075 と同じく先に適用しておく（範囲適用の上限は 0073
    // のため二重適用にはならない）。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0078_waiting_request_dedup_key.sql"),
        "utf8",
      ),
    );
    // B1（migration 0081）で subtasks へ足した列（last_signal_at
    // ／stage／suspend_reason／est_source）も現行スキーマが前提と
    // するため、列だけ先に足しておく。0081 本体の先行適用はでき
    // ない（後段テーブルのトリガーを含むため）。
    await client.executeMultiple(`
      ALTER TABLE subtasks ADD COLUMN last_signal_at integer;
      ALTER TABLE subtasks ADD COLUMN stage text NOT NULL DEFAULT 'todo';
      ALTER TABLE subtasks ADD COLUMN suspend_reason text;
      ALTER TABLE subtasks ADD COLUMN est_source text;
    `);
    const rawDb = drizzle(client, { schema });
    const ctx = {
      db: () => rawDb,
      slug: "jin-bu-bodo",
      invocationId: "migration-0073-test",
      spaceDir: "/tmp",
      blobs: undefined,
      invalidateQueries: () => {},
      agent: { spawnTask: async () => {} },
      executePrivileged: async () => {
        throw new Error("privileged unavailable in tests");
      },
    } as unknown as Ctx;
    return { ctx, rawDb, client, applyRange };
  }

  test("T28 遅れて作られた待避がある従来依頼：0072 の (c-2) で standalone に倒れても、0073 は推測せず棚卸しと個別判定で legacy に戻せる", async () => {
    const { ctx, rawDb, client, applyRange } = await makePhaseHarness();
    const id = await createRankedItem(ctx, rawDb, "待避が遅れて作られた従来依頼の案件", 1);
    const c1 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // 従来経路の依頼をトリガーに作らせる（入場の書き込みで
    // 待避もできる）。
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1289-t28-legacy' WHERE id = ?",
      args: [id],
    });
    const born = (await requestsOf(rawDb, id))[0]!;
    expect(born.answerMode).toBe("legacy");
    // 待避が遅れて作られた形を再現する：入場時点で進められ
    // るサブタスクが残っていた案件では待避は入場時に作られ
    // ず、後で作られる。その待避の作成時刻は、トリガー作成
    // 行の出生より明確に後になる。
    await client.execute({
      sql: "UPDATE waiting_queue_holds SET created_at = ? WHERE item_id = ?",
      args: [born.createdAt.getTime() + 5000, id],
    });
    const holds = await holdsOf(rawDb, id);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.createdAt.getTime()).toBe(
      born.createdAt.getTime() + 5000,
    );
    // 0070 → 0071：参照＋出生プロファイルで legacy のまま。
    await applyRange(
      "0069_waiting_request_answer_mode.sql",
      "0071_waiting_request_answer_mode_backfill_fix.sql",
    );
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("legacy");
    // 0072 の (c-2)：待避が明確に後＝引き継ぎとみなして
    // standalone へ倒れる（是正前の誤分類を固定する）。
    await applyRange(
      "0071_waiting_request_answer_mode_backfill_fix.sql",
      "0072_waiting_request_answer_mode_provenance_fix.sql",
    );
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe(
      "standalone",
    );
    // 0073：(c) を撤回したため、この行は推測で戻さない（値
    // は倒れたまま）。代わりに棚卸しに出る。
    await applyRange(
      "0072_waiting_request_answer_mode_provenance_fix.sql",
      "0073_waiting_request_answer_mode_evidence_scope.sql",
    );
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe(
      "standalone",
    );
    const list = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list.ambiguous.map((a) => a.request_id)).toEqual([
      "req-1289-t28-legacy",
    ]);
    // 個別判定で legacy に戻すと、棚卸しから消える。
    const set = await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: "req-1289-t28-legacy",
      answer_mode: "legacy",
    });
    expect(set.already).toBe(false);
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("legacy");
    const list2 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list2.ambiguous).toHaveLength(0);
    // 判定後の「済」は legacy と同等に、案件の確認サブタス
    // クを両方完了し、案件自体も完了する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: "req-1289-t28-legacy",
      target_version: null,
      operation_id: "op-1289-t28",
    });
    expect(done.ok).toBe(true);
    expect(new Set(done.completed_subtask_ids)).toEqual(
      new Set([c1, c2]),
    );
    expect(done.status).toBe("完了");
  });

  test("T29 参照されていない従来依頼の形の open 行：0072 の (b) で standalone に倒れても、0073 は書き換えず棚卸しに出る", async () => {
    const { ctx, rawDb, client, applyRange } = await makePhaseHarness();
    const id = await createRankedItem(ctx, rawDb, "参照先が閉じて従来依頼の形だけが open な案件", 1);
    const ts = 1795000000000;
    // 従来経路の依頼をトリガーに作らせ、案件が参照した状態
    // にしてから、その参照先を閉じる（T24 と同じ土台）。
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1289-t29-ref' WHERE id = ?",
      args: [id],
    });
    await client.execute({
      sql: "UPDATE waiting_requests SET state = 'closed', resolved_at = ?, updated_at = ? WHERE request_id = 'req-1289-t29-ref'",
      args: [ts + 1000, ts + 1000],
    });
    // 参照されていない open 行：従来依頼の出生プロファイル
    // （属性なし・掲載済みで出生）で、answer_mode は
    // 'legacy' と記録されている。参照の解除と解決が対にな
    // らない経路で参照を失った従来依頼がこの形になる。
    await client.execute({
      sql: "INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at, answer_mode) VALUES (?, 'req-1289-t29-open', 'confirmation', 'open', ?, ?, ?, 'legacy')",
      args: [id, ts, ts, ts],
    });
    // 0070 → 0073 を適用する。0071 の全行再判定と 0072 の
    // (b) を経て、記録されていた legacy は standalone に倒
    // れる（是正前の誤分類を固定する）。0073 自身は (b) を
    // 撤回したため、この行を推測では戻さない。
    await applyRange(
      "0069_waiting_request_answer_mode.sql",
      "0073_waiting_request_answer_mode_evidence_scope.sql",
    );
    const open = (await requestsOf(rawDb, id)).find(
      (r) => r.requestId === "req-1289-t29-open",
    )!;
    expect(open.state).toBe("open");
    expect(open.answerMode).toBe("standalone");
    // 棚卸し：参照されていない open 行も対象になり、閉じた
    // 参照先は出ない。
    const list = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list.ambiguous.map((a) => a.request_id)).toEqual([
      "req-1289-t29-open",
    ]);
    expect(list.ambiguous[0]!.item_id).toBe(id);
    // 個別判定で legacy に戻すと、棚卸しから消える。
    const set = await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: "req-1289-t29-open",
      answer_mode: "legacy",
    });
    expect(set.already).toBe(false);
    const fixed = (await requestsOf(rawDb, id)).find(
      (r) => r.requestId === "req-1289-t29-open",
    )!;
    expect(fixed.answerMode).toBe("legacy");
    const list2 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list2.ambiguous).toHaveLength(0);
  });

  test("T30 棚卸しの定義の一致：待避の証拠がある行も出て、0073 適用後に作られた行は出ず、判定は記録される", async () => {
    const { ctx, rawDb, client, applyRange } = await makePhaseHarness();
    // 行A：待避の時刻証拠がある従来依頼（旧定義では棚卸し
    // から外れていた）。
    const idA = await createRankedItem(ctx, rawDb, "待避の証拠がある従来依頼の案件", 1);
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1289-t30-hold' WHERE id = ?",
      args: [idA],
    });
    // 行B：属性つきの単独依頼（(a) で証明できるため、棚卸
    // しには出ない）。
    const { id: idB } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "属性つき単独依頼の案件",
      status: null,
    });
    const ts = 1795000000000;
    await client.execute({
      sql: "INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at, answer_mode, instruction) VALUES (?, 'req-1289-t30-attr', 'confirmation', 'open', ?, ?, ?, 'standalone', '実画面で確認して')",
      args: [idB, ts, ts, ts],
    });
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1289-t30-attr' WHERE id = ?",
      args: [idB],
    });
    // 全 migration（0070→0073）を適用する。
    await applyRange(
      "0069_waiting_request_answer_mode.sql",
      "0073_waiting_request_answer_mode_evidence_scope.sql",
    );
    expect((await requestsOf(rawDb, idA))[0]!.answerMode).toBe("legacy");
    expect((await requestsOf(rawDb, idB))[0]!.answerMode).toBe(
      "standalone",
    );
    // 棚卸し：行Aだけが出る（行Bは属性で証明済み）。
    const list = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list.ambiguous.map((a) => a.request_id)).toEqual([
      "req-1289-t30-hold",
    ]);
    // 0073 の適用後に実行時コードが作った行は、記録された
    // 方式がそのまま正しいため棚卸しに出ない（範囲の固定）。
    const idC = await createRankedItem(ctx, rawDb, "0073適用後に作られた従来依頼の案件", 2);
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1289-t30-new' WHERE id = ?",
      args: [idC],
    });
    const { id: idD } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "0073適用後に作られた単独依頼の案件",
      status: null,
    });
    const bare = await Actions.createWaitingRequest.handler(ctx, {
      item_id: idD,
      publish: true,
    });
    expect(bare.ok).toBe(true);
    const list2 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list2.ambiguous.map((a) => a.request_id)).toEqual([
      "req-1289-t30-hold",
    ]);
    // 判定の記録：現在値のまま（legacy）で設定しても、
    // waiting_request_mode_judgments に記録され、棚卸しか
    // ら消える（指摘3の後半は実装の再確認で記録ありと確定
    // したため、記録そのものを固定する）。
    const set = await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: idA,
      request_id: "req-1289-t30-hold",
      answer_mode: "legacy",
    });
    expect(set.already).toBe(true);
    const judgments = await rawDb
      .select()
      .from(schema.waitingRequestModeJudgments)
      .where(
        eq(
          schema.waitingRequestModeJudgments.requestId,
          "req-1289-t30-hold",
        ),
      );
    expect(judgments).toHaveLength(1);
    expect(judgments[0]!.answerMode).toBe("legacy");
    const list3 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list3.ambiguous).toHaveLength(0);
  });
});

// 応答方式の競合と原子性（item 139 subtask 1294、2026-11-23、
// Codexの再々々々々々レビュー指摘・高2件への対応）。
//
// T31（指摘1・高）：応答の書き込みガードの競合。進行中の「済」
// が方式 legacy を読み終えた後に、担当者が
// setWaitingRequestAnswerMode で standalone へ変えると、修正
// 前は旧方式（legacy）のバッチがそのまま確定し、個別判定の後
// でも案件全体の確認が完了してしまった。修正後は、書き込み時
// 点ガードが answer_mode の一致も照合するため、旧方式のバッ
// チは巻き戻り、「済」は方式変更として明確に失敗する。応答し
// 直すと判定後の方式で処理される。競合の再現は
// waitingRecheckRace と同じ手法（db.batch を Proxy で包み、
// 確定バッチの直前に干渉を割り込ませる）。
//
// T32（指摘2・高）：判定記録と方式の同時確定。修正前は
// setWaitingRequestAnswerMode が方式の UPDATE を確定させた
// 後に判定記録を別の await で書いていたため、記録の書き込み
// が失敗すると「方式は変わったのに記録が無い」中途半端な状
// 態が残った。修正後は同一バッチで確定させるため、記録の書
// き込みを失敗させると方式の変更もろとも巻き戻り、依頼は棚
// 卸しに残る。
describe("応答方式の競合と原子性（item 139 subtask 1294）", () => {
  async function makeRaceHarness() {
    const client = createClient({ url: ":memory:" });
    const dir = join(import.meta.dir, "../../drizzle");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const f of files) {
      await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
    }
    const rawDb = drizzle(client, { schema });
    let beforeBatch: (() => Promise<void>) | null = null;
    const wrappedDb = new Proxy(rawDb, {
      get(target, prop) {
        if (prop === "batch" && beforeBatch) {
          return async (...args: unknown[]) => {
            const run = beforeBatch;
            beforeBatch = null;
            await run!();
            return (
              target.batch as (...a: unknown[]) => Promise<unknown>
            )(...args);
          };
        }
        const value = (target as unknown as Record<PropertyKey, unknown>)[
          prop
        ];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const baseCtx = {
      slug: "jin-bu-bodo",
      invocationId: "answer-mode-race-test",
      spaceDir: "/tmp",
      blobs: undefined,
      invalidateQueries: () => {},
      agent: { spawnTask: async () => {} },
      executePrivileged: async () => {
        throw new Error("privileged unavailable in tests");
      },
    };
    const ctx = { ...baseCtx, db: () => rawDb } as unknown as Ctx;
    const wrappedCtx = {
      ...baseCtx,
      db: () => wrappedDb,
    } as unknown as Ctx;
    return {
      ctx,
      wrappedCtx,
      rawDb,
      client,
      interfereBeforeBatchOnce(run: () => Promise<void>) {
        beforeBatch = run;
      },
    };
  }

  async function makePhaseHarness() {
    const client = createClient({ url: ":memory:" });
    const dir = join(import.meta.dir, "../../drizzle");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const apply = async (upto: string) => {
      for (const f of files) {
        if (f <= upto) {
          await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
        }
      }
    };
    const applyRange = async (after: string, upto: string) => {
      for (const f of files) {
        if (f > after && f <= upto) {
          await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
        }
      }
    };
    await apply("0069_waiting_request_answer_mode.sql");
    // subtask 1328：0074（instruction_auto 列）は現行コード
    // （drizzle スキーマ）が前提とする追加列で、検証対象の
    // migration は参照しない。本番では全 migration が適用さ
    // れてから新コードが動くため、段階適用の検証を妨げない
    // よう、ここで先に適用しておく（範囲適用の上限は 0073
    // のため二重適用にはならない）。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0074_waiting_request_instruction_auto.sql"),
        "utf8",
      ),
    );
    // 0075（questions／answers 列）も現行スキーマが前提とする
    // 追加列のため、0074 と同じく先に適用しておく。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0075_add_waiting_request_questions_and_answers.sql"),
        "utf8",
      ),
    );
    // 0078（dedup_key 列、第1ゲーム最終仕様 項目2、subtask
    // 2146）も現行スキーマが前提とする追加列のため、0074・
    // 0075 と同じく先に適用しておく（範囲適用の上限は 0073
    // のため二重適用にはならない）。
    await client.executeMultiple(
      readFileSync(
        join(dir, "0078_waiting_request_dedup_key.sql"),
        "utf8",
      ),
    );
    // B1（migration 0081）で subtasks へ足した列（last_signal_at
    // ／stage／suspend_reason／est_source）も現行スキーマが前提と
    // するため、列だけ先に足しておく。0081 本体の先行適用はでき
    // ない（後段テーブルのトリガーを含むため）。
    await client.executeMultiple(`
      ALTER TABLE subtasks ADD COLUMN last_signal_at integer;
      ALTER TABLE subtasks ADD COLUMN stage text NOT NULL DEFAULT 'todo';
      ALTER TABLE subtasks ADD COLUMN suspend_reason text;
      ALTER TABLE subtasks ADD COLUMN est_source text;
    `);
    const rawDb = drizzle(client, { schema });
    const ctx = {
      db: () => rawDb,
      slug: "jin-bu-bodo",
      invocationId: "answer-mode-atomicity-test",
      spaceDir: "/tmp",
      blobs: undefined,
      invalidateQueries: () => {},
      agent: { spawnTask: async () => {} },
      executePrivileged: async () => {
        throw new Error("privileged unavailable in tests");
      },
    } as unknown as Ctx;
    return { ctx, rawDb, client, applyRange };
  }

  test("T31 個別判定が「済」の読み取り後に割り込むと、旧方式では確定せず明確に失敗し、応答し直すと判定後の方式で処理される", async () => {
    const h = await makeRaceHarness();
    const id = await createRankedItem(h.ctx, h.rawDb, "方式競合の案件", 1);
    const c1 = await insertSubtaskDirect(h.rawDb, id, {
      title: "実画面で確認する1",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const c2 = await insertSubtaskDirect(h.rawDb, id, {
      title: "実画面で確認する2",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // 従来経路の依頼をトリガーに作らせる（属性なし・対象なし
    // の bare な行で、方式は legacy と記録されている）。
    await h.client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1294-t31' WHERE id = ?",
      args: [id],
    });
    const born = (await requestsOf(h.rawDb, id))[0]!;
    expect(born.answerMode).toBe("legacy");
    expect(born.targetSubtaskId).toBeNull();

    // 「済」（後発）は方式 legacy を読み終えている。確定バッ
    // チの直前に、担当者の個別判定（standalone への変更と判
    // 定記録）を割り込ませる。
    h.interfereBeforeBatchOnce(async () => {
      const set = await Actions.setWaitingRequestAnswerMode.handler(
        h.ctx,
        {
          item_id: id,
          request_id: "req-1294-t31",
          answer_mode: "standalone",
        },
      );
      expect(set.already).toBe(false);
    });
    await expect(
      Actions.markWaitingDone.handler(h.wrappedCtx, {
        item_id: id,
        request_id: "req-1294-t31",
        target_version: null,
        operation_id: "op-1294-t31-first",
      }),
    ).rejects.toThrow(
      "応答方式が個別判定で「standalone」に変更されたため",
    );

    // 何も確定していない：依頼は open のまま（方式は判定後の
    // standalone）、確認は未完了のまま、案件は対応待ちのま
    // ま、応答記録も作られていない。
    const afterFail = (await requestsOf(h.rawDb, id)).find(
      (r) => r.requestId === "req-1294-t31",
    )!;
    expect(afterFail.state).toBe("open");
    expect(afterFail.answerMode).toBe("standalone");
    expect((await subtaskRow(h.rawDb, c1)).done).toBe(0);
    expect((await subtaskRow(h.rawDb, c2)).done).toBe(0);
    expect((await itemRow(h.rawDb, id)).status).toBe("対応待ち");
    const ops = await h.rawDb
      .select()
      .from(schema.waitingOperations)
      .where(eq(schema.waitingOperations.itemId, id));
    expect(ops).toHaveLength(0);

    // 応答し直すと、判定後の方式（standalone・対象なし）で処
    // 理される：依頼だけが解決し、確認サブタスクは完了しな
    // い。残りが確認だけなので、新しい従来依頼が発行されて
    // 対応待ちに留まる。
    const done = await Actions.markWaitingDone.handler(h.ctx, {
      item_id: id,
      request_id: "req-1294-t31",
      target_version: null,
      operation_id: "op-1294-t31-retry",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([]);
    expect(done.status).toBe("対応待ち");
    expect((await subtaskRow(h.rawDb, c1)).done).toBe(0);
    expect((await subtaskRow(h.rawDb, c2)).done).toBe(0);
    const resolved = (await requestsOf(h.rawDb, id)).find(
      (r) => r.requestId === "req-1294-t31",
    )!;
    expect(resolved.state).not.toBe("open");
    const item = await itemRow(h.rawDb, id);
    expect(item.status).toBe("対応待ち");
    const openReqs = (await requestsOf(h.rawDb, id)).filter(
      (r) => r.state === "open",
    );
    expect(openReqs).toHaveLength(1);
    expect(openReqs[0]!.requestId).not.toBe("req-1294-t31");
    expect(openReqs[0]!.answerMode).toBe("legacy");
    expect(item.waitingRequestId).toBe(openReqs[0]!.requestId);
  });

  test("T32 判定記録の書き込みが失敗すると、方式の変更もろとも巻き戻り、棚卸しに残る", async () => {
    const { ctx, rawDb, client, applyRange } = await makePhaseHarness();
    const id = await createRankedItem(ctx, rawDb, "判定の原子性の案件", 1);
    await insertSubtaskDirect(rawDb, id, {
      title: "実画面で確認する",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = 'req-1294-t32' WHERE id = ?",
      args: [id],
    });
    await applyRange(
      "0069_waiting_request_answer_mode.sql",
      "0073_waiting_request_answer_mode_evidence_scope.sql",
    );
    // 前提：属性なしの open 行が棚卸しに出て、方式は legacy。
    const list0 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list0.ambiguous.map((a) => a.request_id)).toEqual([
      "req-1294-t32",
    ]);
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("legacy");

    // 判定記録への INSERT を失敗させる（判定の書き込み中の
    // 失敗のシミュレーション）。
    await client.execute(
      "CREATE TRIGGER fail_mode_judgment_insert BEFORE INSERT ON waiting_request_mode_judgments BEGIN SELECT RAISE(ABORT, 'simulated judgment write failure'); END",
    );
    let setError: unknown = null;
    try {
      await Actions.setWaitingRequestAnswerMode.handler(ctx, {
        item_id: id,
        request_id: "req-1294-t32",
        answer_mode: "standalone",
      });
    } catch (e) {
      setError = e;
    }
    expect(setError).not.toBeNull();
    await client.execute("DROP TRIGGER fail_mode_judgment_insert");

    // 中途半端な更新は残っていない：方式は legacy のまま、
    // 判定記録は無く、棚卸しにも残る。
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("legacy");
    const judgments = await rawDb
      .select()
      .from(schema.waitingRequestModeJudgments)
      .where(
        eq(schema.waitingRequestModeJudgments.requestId, "req-1294-t32"),
      );
    expect(judgments).toHaveLength(0);
    const list1 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list1.ambiguous.map((a) => a.request_id)).toEqual([
      "req-1294-t32",
    ]);

    // 失敗要因が無くなれば、判定は方式変更と記録がそろって
    // 確定し、棚卸しから消える。
    const set = await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: "req-1294-t32",
      answer_mode: "standalone",
    });
    expect(set.already).toBe(false);
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe(
      "standalone",
    );
    const judgments2 = await rawDb
      .select()
      .from(schema.waitingRequestModeJudgments)
      .where(
        eq(schema.waitingRequestModeJudgments.requestId, "req-1294-t32"),
      );
    expect(judgments2).toHaveLength(1);
    expect(judgments2[0]!.answerMode).toBe("standalone");
    const list2 = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(list2.ambiguous).toHaveLength(0);
  });

  for (const action of ["markWaitingDone", "requestWaitingRedo"] as const) {
    test(`subtask 1299: ${action} は棚卸しの個別判定が済むまで保留する`, async () => {
      const { ctx, rawDb, client, applyRange } = await makePhaseHarness();
      const id = await createRankedItem(ctx, rawDb, "判定待ちの案件", 1);
      const confirmation = await insertSubtaskDirect(rawDb, id, {
        title: "別の確認",
        people: "オーナー",
        waitingRole: "confirmation",
      });
      const requestId = "req-1299-pending";
      await client.execute({
        sql: "UPDATE items SET status = '対応待ち', waiting_request_id = ? WHERE id = ?",
        args: [requestId, id],
      });
      await applyRange(
        "0069_waiting_request_answer_mode.sql",
        "0073_waiting_request_answer_mode_evidence_scope.sql",
      );
      const inventory = await Actions.listAmbiguousWaitingRequestModes.handler(ctx, {});
      expect(inventory.ambiguous.map((row) => row.request_id)).toEqual([requestId]);
      expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("legacy");

      // 他の依頼の判定記録があっても、この依頼は保留のまま。
      const otherId = await createRankedItem(ctx, rawDb, "別の判定済み案件", 2);
      const otherRequestId = "req-1299-other";
      await client.execute({
        sql: "UPDATE items SET status = '対応待ち', waiting_request_id = ? WHERE id = ?",
        args: [otherRequestId, otherId],
      });
      await Actions.setWaitingRequestAnswerMode.handler(ctx, {
        item_id: otherId,
        request_id: otherRequestId,
        answer_mode: "legacy",
      });

      const args = {
        item_id: id,
        request_id: requestId,
        target_version: null,
        operation_id: "op-1299-pending",
        comment: "確認のやり直し",
      };
      await expect(Actions[action].handler(ctx, args)).rejects.toThrow(
        "応答方式の個別判定が未確定",
      );
      expect((await requestsOf(rawDb, id))[0]!.state).toBe("open");
      expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
      expect((await subtaskRow(rawDb, confirmation)).done).toBe(0);
      expect(await rawDb.select().from(schema.waitingOperations)).toHaveLength(0);

      await Actions.setWaitingRequestAnswerMode.handler(ctx, {
        item_id: id,
        request_id: requestId,
        answer_mode: "standalone",
      });
      const answered = await Actions[action].handler(ctx, args);
      expect(answered.ok).toBe(true);
      expect((await requestsOf(rawDb, id)).find((row) => row.requestId === requestId)?.state)
        .toBe("resolved");
      expect((await subtaskRow(rawDb, confirmation)).done).toBe(0);
    });
  }

  test("subtask 1299: 後着の同方式判定が先に確定した方式変更を台帳から消さない", async () => {
    const { ctx, rawDb, client } = await makeRaceHarness();
    const id = await createRankedItem(ctx, rawDb, "判定記録が競合する案件", 1);
    const requestId = "req-1299-race";
    await client.execute({
      sql: "UPDATE items SET status = '対応待ち', waiting_request_id = ? WHERE id = ?",
      args: [requestId, id],
    });
    const args = { item_id: id, request_id: requestId };
    let intervened = false;
    const racingClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return async (statement: InStatement) => {
            const query = typeof statement === "string" ? statement : statement.sql;
            if (query.startsWith('insert into "waiting_request_mode_judgments"')) {
              intervened = true;
              const changed = await Actions.setWaitingRequestAnswerMode.handler(ctx, {
                ...args,
                answer_mode: "standalone",
              });
              expect(changed.already).toBe(false);
            }
            return target.execute(statement);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const racingDb = drizzle(racingClient, { schema });
    const racingCtx = { ...ctx, db: () => racingDb } as unknown as Ctx;
    const delayedJudgment = Actions.setWaitingRequestAnswerMode.handler(racingCtx, {
      ...args,
      answer_mode: "legacy",
    });
    await expect(delayedJudgment).rejects.toThrow("競合");
    expect(intervened).toBe(true);
    expect((await requestsOf(rawDb, id))[0]!.answerMode).toBe("standalone");
    const judgments = await rawDb.select().from(schema.waitingRequestModeJudgments);
    expect(judgments.map((row) => [row.requestId, row.answerMode])).toEqual([
      [requestId, "standalone"],
    ]);
  });
});

describe("確認サブタスクの対応待ち自動掲載（item 139 subtask 1316）", () => {
  test("S1 (a) 移行で生まれた依頼は instruction にサブタスクのタイトルが入り、掲載済みで一覧に出る形になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "自動掲載の確認だけの案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面でダウンロードボタンを確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("open");
    expect(reqs[0]!.instruction).toBe(
      "実画面でダウンロードボタンを確認する",
    );
    expect(reqs[0]!.publishedAt).not.toBeNull();
  });

  test("S2 前提の保持：キュー内案件へ確認を足しても自動で依頼は作られず、明示作成がそのまま成功する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "作業が残る案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const conf = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "畳んだカードにボタンが出るか確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // 自動では依頼を作らない（明示作成の前提を守る）。
    expect(await requestsOf(rawDb, id)).toHaveLength(0);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBeNull();
    expect(item.rank).toBe(1);
    // 呼び出し側の明示作成は従来どおり成功し、対象にひもづく。
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "畳んだカードにボタンが出るか確認する",
      target_subtask_id: conf.id,
      publish: true,
    });
    expect(created.published).toBe(true);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.targetSubtaskId).toBe(conf.id);
    expect(reqs[0]!.answerMode).toBe("standalone");
  });

  test("S3 (a) 実作業の完了で残りが確認だけになると移行し、依頼の instruction に確認のタイトルが入る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "完了で移行する案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "納品物の表示を確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.instruction).toBe("納品物の表示を確認する");
    expect(reqs[0]!.publishedAt).not.toBeNull();
  });

  test("S4 (b) 既に未解決の確認依頼がある案件へ別の確認サブタスクを足すと、保存は成功し、衝突は応答の別項目で返る（subtask 1319、高3）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "依頼が埋まっている案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "先行する確認依頼",
      publish: true,
    });
    const created = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "後から足した確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // 保存は成功し、確定したサブタスクの ID が返る（再送で重複
    // しない）。衝突は waiting_surface の別項目で返る。
    expect(created.id).toBeGreaterThan(0);
    expect(created.waiting_surface?.conflict).toBe(true);
    expect(created.waiting_surface?.listed).toBe(false);
    expect(created.waiting_surface?.message).toContain(
      "対応待ち一覧へ載せられませんでした",
    );
    expect(created.waiting_surface?.message).toContain(
      "サブタスク自体は保存済み",
    );
    // サブタスク自体は保存済みで、依頼は先行する1件のまま。
    const subs = await rawDb
      .select()
      .from(schema.subtasks)
      .where(eq(schema.subtasks.itemId, id));
    expect(subs.some((s) => s.title === "後から足した確認")).toBe(true);
    expect(subs.find((s) => s.title === "後から足した確認")!.id).toBe(
      created.id,
    );
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.instruction).toBe("先行する確認依頼");
  });

  test("S5 (b) updateSubtask で確認に変えた場合も、保存は成功し、衝突は応答の別項目で返る（subtask 1319、高3）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "役割変更で衝突する案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const plain = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "あとで確認に変える",
      people: "オーナー",
    });
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "先行する確認依頼",
      publish: true,
    });
    const res = await Actions.updateSubtask.handler(ctx, {
      id: plain.id,
      waiting_role: "confirmation",
    });
    expect(res.ok).toBe(true);
    expect(res.waiting_surface?.conflict).toBe(true);
    expect(res.waiting_surface?.listed).toBe(false);
    // 役割変更自体は保存されている。
    expect((await subtaskRow(rawDb, plain.id)).waitingRole).toBe(
      "confirmation",
    );
  });

  test("S6 否定：確認でないサブタスクには依頼を作らない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "通常作業の案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業だけ",
      people: "Muse サブエージェント 1",
    });
    expect(await requestsOf(rawDb, id)).toHaveLength(0);
  });

  test("S7 (高1) 棚卸し対象になり得る旧依頼は、移行でも instruction を自動充填されず、棚卸しに残る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "旧依頼が残る案件", 1);
    await insertSubtaskDirect(rawDb, id, {
      title: "旧い確認",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // migration 0073 の適用時点に存在した素の依頼（直接作成の属
    // 性が全て NULL）を直接再現し、棚卸し範囲に含まれる状態に
    // する。
    const requestId = crypto.randomUUID();
    await rawDb.insert(schema.waitingRequests).values({
      itemId: id,
      requestId,
      kind: "confirmation",
      state: "open",
      publishedAt: new Date(),
      instruction: null,
      answerMode: "legacy",
    });
    await rawDb
      .update(schema.waitingRequestModeInventoryScope)
      .set({ maxRequestRowId: 999999 });
    const sweep = await Actions.reconcileConfirmationOnlyQueueItems.handler(
      ctx,
      { item_ids: [id] },
    );
    expect(sweep.moved).toBe(1);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    // 移行はしたが、旧依頼の instruction は自動充填されない。
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.instruction).toBeNull();
    // 棚卸しにも残り、個別判定へ回る。
    const amb = await Actions.listAmbiguousWaitingRequestModes.handler(
      ctx,
      {},
    );
    expect(amb.ambiguous.some((a) => a.request_id === requestId)).toBe(
      true,
    );
  });

  test("S8 (高2) 単独依頼はひもづけ先の確認のタイトルで充填される（先頭の別の確認は入らない）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "単独依頼の案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "先頭の確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "ひもづけ先の確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // instruction 無しの単独依頼を B にひもづけて作る。
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_subtask_id: confB.id,
      publish: true,
    });
    // 実作業の完了で移行し、依頼は引き継がれる。
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.targetSubtaskId).toBe(confB.id);
    expect(reqs[0]!.instruction).toBe("ひもづけ先の確認B");
  });

  test("S9 (高2) 従来方式で確認が複数ある場合、instruction は全件と応答範囲を示す", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "確認が複数の案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.instruction).toContain("確認A");
    expect(reqs[0]!.instruction).toContain("確認B");
    expect(reqs[0]!.instruction).toContain("全件まとめての回答");
  });

  test("S10 (中1) 既に確認だったサブタスクのタイトル編集は、既存の未解決依頼と衝突にしない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "編集が衝突しない案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const conf = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "前からある確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "先行する確認依頼",
      publish: true,
    });
    const res = await Actions.updateSubtask.handler(ctx, {
      id: conf.id,
      title: "前からある確認（改題）",
    });
    expect(res.ok).toBe(true);
    expect(res.waiting_surface?.conflict).toBe(false);
    expect((await subtaskRow(rawDb, conf.id)).title).toBe(
      "前からある確認（改題）",
    );
  });

  test("S11 (中1) 対応待ちの従来方式の案件へ確認を足すと、自動文面が追加後の集合へ更新される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "追加で文面が伸びる案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    let item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認A");
    const added = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    expect(added.waiting_surface?.listed).toBe(true);
    expect(added.waiting_surface?.conflict).toBe(false);
    reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.instruction).toContain("確認A");
    expect(reqs[0]!.instruction).toContain("確認B");
    item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
  });

  test("S12 (中3) 単独依頼への済みで発行される次の依頼にも、バッチの中で instruction が入る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "次の依頼が発行される案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認Aだけ見て",
      target_subtask_id: confA.id,
      publish: true,
    });
    // 実作業の完了で移行し、単独依頼は引き継がれる。
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    let item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    // 単独依頼へ「済み」：A だけ完了し、残りの確認 B 向けに新し
    // い従来方式の依頼が同じバッチで発行される。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: null,
      operation_id: "op-s12-done",
    });
    expect(done.ok).toBe(true);
    item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    const open = reqs.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.requestId).toBe(item.waitingRequestId!);
    expect(open[0]!.answerMode).toBe("legacy");
    expect(open[0]!.instruction).toBe("確認B");
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(1);
  });
});

describe("確認サブタスクの対応待ち自動掲載・ラウンド2（item 139 subtask 1324）", () => {
  test("S13 (高3) 対象を保持したまま legacy へ判定変更された依頼は、充填・掲載・応答の全てで従来方式として扱われる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "方式変更された依頼の案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_subtask_id: confA.id,
      publish: true,
    });
    // 対象（確認A）を保持したまま、個別判定で従来方式へ変更する。
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      answer_mode: "legacy",
    });
    // 実作業の完了で対応待ちへ移行し、依頼は引き継がれる。
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.answerMode).toBe("legacy");
    expect(reqs[0]!.targetSubtaskId).toBe(confA.id);
    // 充填は従来方式の文面（全件）になる。対象1件だけの文面には
    // ならない（方式判定を fill・surface・応答で共用する）。
    expect(reqs[0]!.instruction).toContain("確認A");
    expect(reqs[0]!.instruction).toContain("確認B");
    expect(reqs[0]!.instruction).toContain("全件まとめての回答");
    // 掲載照合も従来方式として扱う：新しい確認を足しても、その
    // 確認は応答範囲に含まれるため衝突にしない。
    const added = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認C",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    expect(added.waiting_surface?.conflict).toBe(false);
    expect(added.waiting_surface?.listed).toBe(true);
    // 応答も従来方式：現在の文面を提示した「済み」で全件が完了する。
    const current = (await requestsOf(rawDb, id))[0]!;
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: null,
      operation_id: "op-s13-done",
      presented_instruction: current.instruction,
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confA.id);
    expect(done.completed_subtask_ids).toContain(confB.id);
    expect(done.completed_subtask_ids).toContain(added.id);
  });

  test("S14 (高2) 未掲載の依頼がある対応待ち案件では、掲載結果は listed: false になる（open な依頼が無い場合も同様）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "未掲載のまま移行する案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // 未掲載の単独依頼を対象つきで作り、対象を保持したまま従来
    // 方式へ判定変更する（未掲載の従来方式依頼を用意するため）。
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_subtask_id: confA.id,
    });
    expect(created.published).toBe(false);
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      answer_mode: "legacy",
    });
    // 実作業の完了で対応待ちへ移行する（未掲載の依頼は引き継が
    // れ、移行だけでは掲載されない）。
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    // 既存の確認のタイトル編集：応答範囲には含まれるが、依頼は
    // 未掲載なので listed は false（掲載済みと偽らない）。
    const res = await Actions.updateSubtask.handler(ctx, {
      id: confA.id,
      title: "確認A（改題）",
    });
    expect(res.ok).toBe(true);
    expect(res.waiting_surface?.conflict).toBe(false);
    expect(res.waiting_surface?.listed).toBe(false);

    // open な依頼が1件も無い対応待ち案件でも listed は false。
    // （items.waiting_request_id を直接書くとトリガーが掲載済み
    // の依頼行を作ってしまうため、通常の移行で対応待ちにした
    // 後、依頼行だけを直接消して「open な依頼が無い」状態を作
    // る。）
    const id2 = await createRankedItem(ctx, rawDb, "依頼の無い対応待ち案件", 2);
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認だけ",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item2 = await itemRow(rawDb, id2);
    expect(item2.status).toBe("対応待ち");
    await rawDb
      .delete(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id2));
    const added = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認その2",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    expect(added.waiting_surface?.listed).toBe(false);
    expect(added.waiting_surface?.conflict).toBe(false);
  });

  test("S15 (高1) 応答は本人が見た依頼文（presented_instruction）と現在の文面が一致するときだけ確定する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "見た文面で応答する案件", 1);
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    let item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqId = item.waitingRequestId!;
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認A");
    // 本人が「確認A」の画面を開いた後に、確認Bが追加されて文面
    // が変わる。
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toContain("確認B");
    // 古い文面の提示では「済み」は確定せず、何も変わらない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: reqId,
        target_version: null,
        operation_id: "op-s15-stale",
        presented_instruction: "確認A",
      }),
    ).rejects.toThrow("変更されています");
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.state).toBe("open");
    item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    // 「やり直し」も同じ照合で止まる。
    await expect(
      Actions.requestWaitingRedo.handler(ctx, {
        item_id: id,
        comment: "直してほしい",
        request_id: reqId,
        target_version: null,
        operation_id: "op-s15-redo-stale",
        presented_instruction: "確認A",
      }),
    ).rejects.toThrow("変更されています");
    item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    // 現在の文面を提示すれば「済み」が確定し、全件が完了する。
    const current = reqs[0]!.instruction;
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: reqId,
      target_version: null,
      operation_id: "op-s15-done",
      presented_instruction: current,
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confA.id);
    // presented_instruction を省略した応答は従来どおり確定する
    // （後方互換）。
    const id2 = await createRankedItem(ctx, rawDb, "文面省略でも応答できる案件", 2);
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認だけ",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item2 = await itemRow(rawDb, id2);
    const done2 = await Actions.markWaitingDone.handler(ctx, {
      item_id: id2,
      request_id: item2.waitingRequestId!,
      target_version: null,
      operation_id: "op-s15-done-compat",
    });
    expect(done2.ok).toBe(true);
  });

  test("S16 (高1) 自動文面は確認の改題・役割解除・削除に追随し、手書き文面は書き換えない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "文面が追随する案件", 1);
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toContain("確認A");
    expect(reqs[0]!.instruction).toContain("確認B");
    // 改題：自動文面の中のタイトルも新しいものへ変わる。
    await Actions.updateSubtask.handler(ctx, {
      id: confB.id,
      title: "確認B・改",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B・改",
    );
    // 役割解除：確認の集合から外れた分は文面からも消える。
    await Actions.updateSubtask.handler(ctx, {
      id: confB.id,
      waiting_role: "parallel",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認A");
    // 削除：残りの確認が無くなれば自動文面は残らない（手書きで
    // はないため、古い文面を残さない）。
    const confC = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認C",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toContain("確認C");
    await Actions.deleteSubtask.handler(ctx, { id: confC.id });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認A");
    await Actions.deleteSubtask.handler(ctx, { id: confA.id });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction ?? "").not.toContain("確認A");
    // 手書き文面は、確認の改題では書き換えない（subtask 1328
    // からは生成元も手書きとして記録する：手書きへの差し替え
    // は実際の書き込み経路が instructionAuto を 0 へ戻すた
    // め、シミュレーションでも同じ確定状態を作る）。
    const id2 = await createRankedItem(ctx, rawDb, "手書き文面の案件", 2);
    const confX = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認X",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await rawDb
      .update(schema.waitingRequests)
      .set({ instruction: "手書きの依頼文", instructionAuto: 0 })
      .where(eq(schema.waitingRequests.itemId, id2));
    await Actions.updateSubtask.handler(ctx, {
      id: confX.id,
      title: "確認X・改",
    });
    const reqs2 = await requestsOf(rawDb, id2);
    expect(reqs2[0]!.instruction).toBe("手書きの依頼文");
  });

  test("S17 (中1) 対応待ちの単独依頼の対象外の既存確認の編集は衝突にせず、新規の確認追加は衝突にする", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "単独依頼と複数確認の案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認Aだけ見て",
      target_subtask_id: confA.id,
      publish: true,
    });
    expect(created.published).toBe(true);
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    // 対象外の既存確認Bのタイトル編集は、新規の掲載ではないた
    // め衝突にしない。
    const edited = await Actions.updateSubtask.handler(ctx, {
      id: confB.id,
      title: "確認B（改題）",
    });
    expect(edited.ok).toBe(true);
    expect(edited.waiting_surface?.conflict).toBe(false);
    // 新規の確認追加は掲載が必要な操作なので、対象に含まれな
    // い場合は衝突として返す。
    const added = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認C",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    expect(added.waiting_surface?.conflict).toBe(true);
    expect(added.waiting_surface?.listed).toBe(false);
  });
});

describe("確認サブタスクの対応待ち自動掲載・ラウンド3（item 139 subtask 1328）", () => {
  test("S18 (高) 確認の追加が文面更新より先に確定した中間状態では、見た対象集合と違う応答も、文面と集合が混在した応答も確定しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "追加と文面更新の競合がある案件", 1);
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqId = item.waitingRequestId!;
    const reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認A");
    // 競合の中間状態の再現：確認Bの行は DB に確定しているが、
    // 依頼文の追随（refresh）はまだ走っていない。アクション経
    // 由で作ると refresh まで一気に進んでしまうため、行を直接
    // 入れて窓を再現する（createSubtask の実経路でも、サブタ
    // スクの INSERT の確定と refresh は別の書き込みである）。
    const confBId = await insertSubtaskDirect(rawDb, id, {
      title: "確認B",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    const midReqs = await requestsOf(rawDb, id);
    expect(midReqs[0]!.instruction).toBe("確認A");
    // 本人は「確認A」だけの画面を見ていた：文面は現在の文面と
    // 一致するが、見た対象集合（Aだけ）と現在の対象集合
    // （A・B）が違うため、「済み」は確定しない。A・B とも未
    // 完了のまま、依頼も open のまま残る。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: reqId,
        target_version: null,
        operation_id: "op-s18-stale-set",
        presented_instruction: "確認A",
        presented_answer_mode: "legacy",
        presented_confirmation_ids: [confA.id],
      }),
    ).rejects.toThrow("確認の対象が画面を開いた後に変更されています");
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);
    expect((await subtaskRow(rawDb, confBId)).done).toBe(0);
    const afterReqs = await requestsOf(rawDb, id);
    expect(afterReqs[0]!.state).toBe("open");
    // 「文面は確認A・対象集合は A と B」の組み合わせも確定し
    // ない（subtask 1330 で S18 の期待を新仕様へ書き直し）：
    // その文面が表示する範囲は A だけであり、A と B の集合は
    // どの表示からも作れない照合値のため、表示と照合値の不
    // 一致として失敗する。ラウンド3まではこの組み合わせで両
    // 方完了することを期待していたが、再々々レビューで期待自
    // 体が誤りとされた（同じシナリオの回帰は S25）。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: reqId,
        target_version: null,
        operation_id: "op-s18-mixed",
        presented_instruction: "確認A",
        presented_answer_mode: "legacy",
        presented_confirmation_ids: [confA.id, confBId],
      }),
    ).rejects.toThrow("表示内容と応答対象が一致していません");
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);
    expect((await subtaskRow(rawDb, confBId)).done).toBe(0);
    // 表示が揃えば（文面の追随が走り、文面が現在の集合のもの
    // になる）、その表示どおりの提示で確定し、全件が完了する。
    await Actions.updateSubtask.handler(ctx, {
      id: confBId,
      title: "確認B・改",
    });
    const alignedReqs = await requestsOf(rawDb, id);
    expect(alignedReqs[0]!.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B・改",
    );
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: reqId,
      target_version: null,
      operation_id: "op-s18-done",
      presented_instruction: alignedReqs[0]!.instruction,
      presented_answer_mode: "legacy",
      presented_confirmation_ids: [confA.id, confBId],
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confA.id);
    expect(done.completed_subtask_ids).toContain(confBId);
  });

  test("S19 (高) 同版の再確認登録で対象を A から B へ付け替えた後、A を見ていた応答は B を完了しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "再確認で対象が付け替わる案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // v1 の単独依頼（対象A）へ「やり直し」が付き、再確認の予
    // 定ができる。
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認Aだけ見て",
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してほしい",
      request_id: first.request_id,
      target_version: "v1",
      operation_id: "op-s19-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: first.request_id,
      source_operation_id: "op-s19-redo",
    });
    // 同じ版 v1 の新しい単独依頼（対象A）が open で存在する状
    // 態で、再確認の登録が instruction を保持したまま対象だけ
    // を B へ付け替える（同版更新の経路）。文面「確認Aだけ見
    // て」は手書き（instruction_auto=0）なので、付け替えでも
    // 文面は保持される。自動文面の付け替えでは、同じ更新で文
    // 面が新しい対象のタイトルへ揃う（subtask 1330、S27）。
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認Aだけ見て",
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: id,
      plan_id: plan.plan_id,
      target_version: "v1",
      target_subtask_id: confB.id,
    });
    expect(registered.updated_existing).toBe(true);
    expect(registered.request_id).toBe(second.request_id);
    const reqs = await requestsOf(rawDb, id);
    const open = reqs.find((r) => r.state === "open")!;
    expect(open.targetSubtaskId).toBe(confB.id);
    expect(open.instruction).toBe("確認Aだけ見て");
    // 本人は付け替え前の画面（対象A・文面「確認Aだけ見て」）
    // を見ていた：依頼ID・版・文面は全て一致するが、見た対象
    // と現在の対象が違うため確定しない。B は完了しない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: second.request_id,
        target_version: "v1",
        operation_id: "op-s19-stale-target",
        presented_instruction: "確認Aだけ見て",
        presented_answer_mode: "standalone",
        presented_target_subtask_id: confA.id,
      }),
    ).rejects.toThrow("応答対象が画面を開いた後に変更されています");
    expect((await subtaskRow(rawDb, confB.id)).done).toBe(0);
    expect(
      (await requestsOf(rawDb, id)).find((r) => r.state === "open"),
    ).toBeDefined();
    // 現在の対象（B）を提示すれば確定し、B だけが完了する
    // （subtask 1330 で根拠を新仕様へ書き直し）：この文面は手
    // 書きであり、対象タイトルから組み立て直す規則を持たな
    // い。カードと応答シートは実際の対象（B）のタイトルを表
    // 示し、提示対象はその表示から作られるため、提示対象＝表
    // 示が成立する。文面が旧対象の名前を含んでいることは、表
    // 示された対象と提示対象の一致を崩さない。自動文面での文
    // 面と対象の混在は、表示から組み立て直した文面との整合
    // チェックで止める（S26）。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: second.request_id,
      target_version: "v1",
      operation_id: "op-s19-done",
      presented_instruction: "確認Aだけ見て",
      presented_answer_mode: "standalone",
      presented_target_subtask_id: confB.id,
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([confB.id]);
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);
  });

  test("S20 (高) 応答方式が standalone から legacy へ変わった後、旧方式で見ていた応答は確定しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "方式が途中で変わる案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認Aだけ見て",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    // 本人が単独依頼の画面を開いた後に、個別判定で従来方式へ
    // 変更される（instruction は保持される）。
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      answer_mode: "legacy",
    });
    // 見た時点の方式（standalone）を提示した応答は、方式の変
    // 更として失敗する。何も完了しない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: created.request_id,
        target_version: null,
        operation_id: "op-s20-stale-mode",
        presented_instruction: "確認Aだけ見て",
        presented_answer_mode: "standalone",
        presented_target_subtask_id: confA.id,
      }),
    ).rejects.toThrow("応答方式が画面を開いた後に変更されています");
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);
    expect((await subtaskRow(rawDb, confB.id)).done).toBe(0);
    // 現在の方式（legacy）と対象集合を提示すれば、従来方式と
    // して全件が完了する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: null,
      operation_id: "op-s20-done",
      presented_instruction: "確認Aだけ見て",
      presented_answer_mode: "legacy",
      presented_confirmation_ids: [confA.id, confB.id],
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confA.id);
    expect(done.completed_subtask_ids).toContain(confB.id);
  });

  test("S21 (中) 単独依頼の対象から確認役割を外すと対象は切り離され、「済み」は資格を失った対象を完了しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "対象の役割が外れる案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認A");
    expect(reqs[0]!.targetSubtaskId).toBe(confA.id);
    // 対象Aの役割を parallel へ変更する：自動文面が消えるだ
    // けでなく、対象のひもづけ自体も外れる（対象なしの単独依
    // 頼として残る）。
    await Actions.updateSubtask.handler(ctx, {
      id: confA.id,
      waiting_role: "parallel",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.targetSubtaskId).toBeNull();
    expect(reqs[0]!.instruction ?? "").toBe("");
    // その依頼への「済み」は依頼自体の解決だけで、資格を失っ
    // た A は完了しない。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: null,
      operation_id: "op-s21-done",
      presented_instruction: null,
      presented_answer_mode: "standalone",
      presented_target_subtask_id: null,
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([]);
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);

    // 応答時点の資格照合（書き込み時点）：役割変更を迂回して
    // 「対象は残っているが役割は parallel」の状態を直接作っ
    // ても、「済み」は対象を完了しない（競合・旧データへの防
    // 御として、完了対象の副問い合わせでも資格を見る）。
    const id2 = await createRankedItem(ctx, rawDb, "資格のない対象が残る案件", 2);
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA2 = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認A2",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created2 = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id2,
      instruction: "対象の確認",
      target_subtask_id: confA2.id,
      publish: true,
    });
    await rawDb
      .update(schema.subtasks)
      .set({ waitingRole: "parallel" })
      .where(eq(schema.subtasks.id, confA2.id));
    const done2 = await Actions.markWaitingDone.handler(ctx, {
      item_id: id2,
      request_id: created2.request_id,
      target_version: null,
      operation_id: "op-s21-done2",
      presented_instruction: "対象の確認",
      presented_answer_mode: "standalone",
      presented_target_subtask_id: confA2.id,
    });
    expect(done2.ok).toBe(true);
    expect(done2.completed_subtask_ids).toEqual([]);
    expect((await subtaskRow(rawDb, confA2.id)).done).toBe(0);
  });

  test("S22 (中) 文面の追随は生成元（自動生成フラグ）で決まり、文字列の一致・不一致には依存しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "文面の由来で追随する案件", 1);
    const confX = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認X",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認X");
    expect(reqs[0]!.instructionAuto).toBe(1);
    // 自動文面は改題に追随し、生成元の記録も自動のまま残る。
    await Actions.updateSubtask.handler(ctx, {
      id: confX.id,
      title: "確認X・改",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認X・改");
    expect(reqs[0]!.instructionAuto).toBe(1);
    // 手書き文面が唯一の確認タイトルと偶然一致しても、自動文
    // 面とは誤判定しない：生成元が手書きの文面は、改題で書き
    // 換えられない（手書きへの差し替えは、実際の書き込み経路
    // が生成元を手書きへ戻す。ここではその確定状態を直接作る）。
    await rawDb
      .update(schema.waitingRequests)
      .set({ instruction: "確認X・改", instructionAuto: 0 })
      .where(eq(schema.waitingRequests.itemId, id));
    await Actions.updateSubtask.handler(ctx, {
      id: confX.id,
      title: "確認X・改2",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認X・改");

    // 並べ替えで保存済み自動文面のタイトル順が現在とずれてい
    // ても、生成元が自動なら追随は止まらない（文字列の順序一
    // 致に依存しない）。
    const id2 = await createRankedItem(ctx, rawDb, "順序がずれた自動文面の案件", 2);
    const confP = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認P",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認Q",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const reqs2 = await requestsOf(rawDb, id2);
    expect(reqs2[0]!.instructionAuto).toBe(1);
    await rawDb
      .update(schema.waitingRequests)
      .set({
        instruction:
          "確認が2件あります（「済み」は全件まとめての回答になります）：確認Q／確認P",
      })
      .where(eq(schema.waitingRequests.itemId, id2));
    await Actions.updateSubtask.handler(ctx, {
      id: confP.id,
      title: "確認P・改",
    });
    const reqs2After = await requestsOf(rawDb, id2);
    expect(reqs2After[0]!.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認P・改／確認Q",
    );
  });

  test("S23 (中) instruction の生成元は作成・充填の経路ごとに記録される", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 直接作成で明示した instruction は手書き（自動ではない）。
    const id = await createRankedItem(ctx, rawDb, "生成元の記録を確認する案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "手で書いた依頼文",
      target_subtask_id: confA.id,
      publish: true,
    });
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instructionAuto).toBe(0);
    // 「済み」のバッチの中で発行される次の依頼の充填文面は自
    // 動生成として記録される（S12 のシナリオ）。
    const id2 = await createRankedItem(ctx, rawDb, "バッチ充填の生成元を確認する案件", 2);
    const work2 = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA2 = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created2 = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id2,
      instruction: "確認Aだけ見て",
      target_subtask_id: confA2.id,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, { id: work2.id, done: true });
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id2,
      request_id: created2.request_id,
      target_version: null,
      operation_id: "op-s23-done",
    });
    reqs = await requestsOf(rawDb, id2);
    const open = reqs.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.instruction).toBe("確認B");
    expect(open[0]!.instructionAuto).toBe(1);
  });

  test("S24 getItemWaitingState は応答照合用の方式・対象・対象集合も返す", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "照合材料を返す案件", 1);
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const legacyState = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(legacyState.open_request_answer_mode).toBe("legacy");
    expect(legacyState.open_request_target_subtask_id).toBeNull();
    expect(legacyState.open_request_confirmation_ids).toEqual([
      confA.id,
      confB.id,
    ]);

    const id2 = await createRankedItem(ctx, rawDb, "単独依頼の照合材料を返す案件", 2);
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA2 = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB2 = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id2,
      instruction: "確認Aだけ見て",
      target_subtask_id: confA2.id,
      publish: true,
    });
    const standaloneState = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id2,
    });
    expect(standaloneState.open_request_answer_mode).toBe("standalone");
    expect(standaloneState.open_request_target_subtask_id).toBe(confA2.id);
    expect(standaloneState.open_request_confirmation_ids).toEqual([
      confA2.id,
      confB2.id,
    ]);
    void rawDb;
  });
});

describe("確認サブタスクの対応待ち自動掲載・ラウンド4（item 139 subtask 1330）", () => {
  test("S25 (高1) 中間状態で「文面は古い集合・提示集合は新しい集合」の応答は、表示と照合値が一致しないため確定しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "表示と提示集合がずれる案件", 1);
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqId = item.waitingRequestId!;
    const reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認A");
    expect(reqs[0]!.instructionAuto).toBe(1);
    // S18 と同じ中間状態：確認Bの行だけが確定し、依頼文はまだ
    // 「確認A」（＝表示されているのは A だけの範囲）。
    const confBId = await insertSubtaskDirect(rawDb, id, {
      title: "確認B",
      people: "オーナー",
      waitingRole: "confirmation",
    });
    // 表示された文面（確認A）と導出された対象集合（A・B）が食
    // い違う組み合わせは、実際に表示された内容からの照合値で
    // はないため確定しない（ラウンド3までの S18 後半はこの組
    // み合わせで両方完了することを期待していたが、再々々レ
    // ビューで期待自体が誤りとされた）。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: reqId,
        target_version: null,
        operation_id: "op-s25-mixed",
        presented_instruction: "確認A",
        presented_answer_mode: "legacy",
        presented_confirmation_ids: [confA.id, confBId],
      }),
    ).rejects.toThrow("表示内容と応答対象が一致していません");
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);
    expect((await subtaskRow(rawDb, confBId)).done).toBe(0);
    expect((await requestsOf(rawDb, id))[0]!.state).toBe("open");
    // 表示が揃う（文面の追随が走って現在の集合の文面になる）
    // と、その表示どおりの提示では確定し、全件が完了する。
    await Actions.updateSubtask.handler(ctx, {
      id: confBId,
      title: "確認B・改",
    });
    const aligned = await requestsOf(rawDb, id);
    expect(aligned[0]!.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B・改",
    );
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: reqId,
      target_version: null,
      operation_id: "op-s25-done",
      presented_instruction: aligned[0]!.instruction,
      presented_answer_mode: "legacy",
      presented_confirmation_ids: [confA.id, confBId],
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confA.id);
    expect(done.completed_subtask_ids).toContain(confBId);
  });

  test("S26 (高1) 単独依頼で自動文面が旧対象のタイトルのまま対象だけ新しい状態では、その組み合わせの応答は確定しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "単独依頼の表示がずれる案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confB.id,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    let reqs = await requestsOf(rawDb, id);
    const open = reqs.find((r) => r.state === "open")!;
    expect(open.instruction).toBe("確認B");
    expect(open.instructionAuto).toBe(1);
    expect(open.targetSubtaskId).toBe(confB.id);
    // 混在した表示の再現：対象は B のまま、自動文面だけが旧対
    // 象 A のタイトルで残っている状態を直接作る（対象の付け
    // 替えが文面の追随より先に確定した中間状態に相当）。
    await rawDb
      .update(schema.waitingRequests)
      .set({ instruction: "確認A" })
      .where(eq(schema.waitingRequests.id, open.id));
    // 表示された文面（確認A）と導出された対象（B）が食い違う
    // 組み合わせでは確定しない。B は完了しない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: created.request_id,
        target_version: "v1",
        operation_id: "op-s26-mixed",
        presented_instruction: "確認A",
        presented_answer_mode: "standalone",
        presented_target_subtask_id: confB.id,
      }),
    ).rejects.toThrow("表示内容と応答対象が一致していません");
    expect((await subtaskRow(rawDb, confB.id)).done).toBe(0);
    expect(
      (await requestsOf(rawDb, id)).find((r) => r.state === "open"),
    ).toBeDefined();
    // 表示が揃う（文面の追随で対象 B のタイトルになる）と、そ
    // の表示どおりの提示では確定し、B だけが完了する。
    await Actions.updateSubtask.handler(ctx, {
      id: confB.id,
      title: "確認B・改",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs.find((r) => r.state === "open")!.instruction).toBe("確認B・改");
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-s26-done",
      presented_instruction: "確認B・改",
      presented_answer_mode: "standalone",
      presented_target_subtask_id: confB.id,
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([confB.id]);
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);
  });

  test("S27 (高1) 同版の再確認登録で対象を付け替えたとき、保持された自動文面は新しい対象のタイトルへ同じ更新で揃える", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "付け替えで文面も揃う案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してほしい",
      request_id: first.request_id,
      target_version: "v1",
      operation_id: "op-s27-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: first.request_id,
      source_operation_id: "op-s27-redo",
    });
    // 同じ版 v1 の新しい単独依頼（対象A、文面は自動充填で対象
    // のタイトルになる）。
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, {
      id: confA.id,
      title: "確認A・改",
    });
    let reqs = await requestsOf(rawDb, id);
    let open = reqs.find((r) => r.state === "open")!;
    expect(open.instruction).toBe("確認A・改");
    expect(open.instructionAuto).toBe(1);
    // 再確認の登録が instruction を保持したまま対象だけを B へ
    // 付け替える：自動文面は旧対象のタイトルのまま残さず、同
    // じ更新で新しい対象のタイトルへ揃える（表示と対象の混在
    // を作らない）。
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: id,
      plan_id: plan.plan_id,
      target_version: "v1",
      target_subtask_id: confB.id,
    });
    expect(registered.updated_existing).toBe(true);
    expect(registered.request_id).toBe(second.request_id);
    reqs = await requestsOf(rawDb, id);
    open = reqs.find((r) => r.state === "open")!;
    expect(open.targetSubtaskId).toBe(confB.id);
    expect(open.instruction).toBe("確認B");
    expect(open.instructionAuto).toBe(1);
    // 揃った表示どおりの提示では確定し、B だけが完了する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: second.request_id,
      target_version: "v1",
      operation_id: "op-s27-done",
      presented_instruction: "確認B",
      presented_answer_mode: "standalone",
      presented_target_subtask_id: confB.id,
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([confB.id]);
    expect((await subtaskRow(rawDb, confA.id)).done).toBe(0);
  });

  test("S28 (中1) createWaitingRequest は未完了の確認でない対象へのひもづけを拒否する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "対象の資格を検証する案件", 1);
    const plain = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "役割未設定のサブタスク",
      people: "オーナー",
    });
    const parallel = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "並行作業",
      people: "オーナー",
      waiting_role: "parallel",
    });
    const doneConf = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "終わった確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.updateSubtask.handler(ctx, { id: doneConf.id, done: true });
    // 役割未設定・並行・完了済みは、いずれも単独依頼の対象に
    // できない（「済み」で依頼だけ解決して対象が残る形を作ら
    // ない）。
    for (const target of [plain.id, parallel.id, doneConf.id]) {
      await expect(
        Actions.createWaitingRequest.handler(ctx, {
          item_id: id,
          target_subtask_id: target,
          publish: true,
        }),
      ).rejects.toThrow("未完了の確認サブタスクではありません");
    }
    expect(
      (await requestsOf(rawDb, id)).filter((r) => r.state === "open"),
    ).toHaveLength(0);
    // 未完了の確認は従来どおり対象にできる。
    const conf = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_subtask_id: conf.id,
      publish: true,
    });
    expect(created.ok).toBe(true);
  });

  test("S29 (中1) registerWaitingRecheck は資格のない対象（引数指定）を拒否し、予定は登録待ちのまま残る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "再確認の対象資格を検証する案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const parallel = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "並行作業",
      people: "Muse サブエージェント 1",
      waiting_role: "parallel",
    });
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認Aだけ見て",
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してほしい",
      request_id: first.request_id,
      target_version: "v1",
      operation_id: "op-s29-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: first.request_id,
      source_operation_id: "op-s29-redo",
    });
    // 並行作業へのひもづけは資格がないため登録できない。予定
    // は登録待ちのまま、依頼は発行されない。
    await expect(
      Actions.registerWaitingRecheck.handler(ctx, {
        item_id: id,
        plan_id: plan.plan_id,
        target_version: "v1",
        target_subtask_id: parallel.id,
      }),
    ).rejects.toThrow("未完了の確認サブタスクではありません");
    const plans = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: id,
      state: "planned",
    });
    expect(plans.plans.map((p) => p.plan_id)).toContain(plan.plan_id);
    expect(
      (await requestsOf(rawDb, id)).filter((r) => r.state === "open"),
    ).toHaveLength(0);
    // 資格のある対象では従来どおり登録できる。
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: id,
      plan_id: plan.plan_id,
      target_version: "v1",
      target_subtask_id: confB.id,
    });
    expect(registered.ok).toBe(true);
    const open = (await requestsOf(rawDb, id)).find((r) => r.state === "open")!;
    expect(open.targetSubtaskId).toBe(confB.id);
  });

  test("S30 (中1) registerWaitingRecheck は、予定のひもづけ先が登録までに完了した場合は登録しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "予定の対象が完了した案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認Aだけ見て",
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してほしい",
      request_id: first.request_id,
      target_version: "v1",
      operation_id: "op-s30-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: first.request_id,
      source_operation_id: "op-s30-redo",
      target_subtask_id: confA.id,
    });
    // 予定の対象が登録前に完了した：その対象への再確認は成立
    // しないため、登録は失敗し、予定は登録待ちのまま残る。
    await Actions.updateSubtask.handler(ctx, { id: confA.id, done: true });
    await expect(
      Actions.registerWaitingRecheck.handler(ctx, {
        item_id: id,
        plan_id: plan.plan_id,
        target_version: "v1",
      }),
    ).rejects.toThrow("未完了の確認サブタスクではありません");
    const plans = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: id,
      state: "planned",
    });
    expect(plans.plans.map((p) => p.plan_id)).toContain(plan.plan_id);
    expect(
      (await requestsOf(rawDb, id)).filter((r) => r.state === "open"),
    ).toHaveLength(0);
  });

  test("S31 (中2) 同じ文字列を明示指定して手書きに切り替えた文面は、その後の自動追随で上書きされない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "手書きへ切り替えた文面の案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認Aだけ見て",
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してほしい",
      request_id: first.request_id,
      target_version: "v1",
      operation_id: "op-s31-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: first.request_id,
      source_operation_id: "op-s31-redo",
    });
    // 同じ版の単独依頼（対象A）。文面は自動充填で対象のタイト
    // ルになり、生成元は自動として記録される。
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, {
      id: confA.id,
      title: "確認A・改",
    });
    let reqs = await requestsOf(rawDb, id);
    let open = reqs.find((r) => r.state === "open")!;
    expect(open.instruction).toBe("確認A・改");
    expect(open.instructionAuto).toBe(1);
    // 再確認の登録が、同じ文字列を明示指定する：文面は同じま
    // ま、生成元だけが手書きになる（手書きへの切り替え）。
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: id,
      plan_id: plan.plan_id,
      target_version: "v1",
      instruction: "確認A・改",
      target_subtask_id: confA.id,
    });
    expect(registered.updated_existing).toBe(true);
    reqs = await requestsOf(rawDb, id);
    open = reqs.find((r) => r.state === "open")!;
    expect(open.instruction).toBe("確認A・改");
    expect(open.instructionAuto).toBe(0);
    // その後の確認の改題で自動追随が走っても、明示指定した文
    // 面は上書きされず、生成元も手書きのまま残る。
    await Actions.updateSubtask.handler(ctx, {
      id: confA.id,
      title: "確認A・改2",
    });
    reqs = await requestsOf(rawDb, id);
    open = reqs.find((r) => r.state === "open")!;
    expect(open.instruction).toBe("確認A・改");
    expect(open.instructionAuto).toBe(0);
  });

  test("S32 (中2) 手書きに切り替えた文面は、対象の役割喪失でひもづけを外しても消えない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "切り離しで手書き文面が残る案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe("確認A");
    expect(reqs[0]!.instructionAuto).toBe(1);
    // 手書きへの切り替えが確定した状態（S22 と同じ作り方：実
    // 際の切り替え経路である再確認登録の明示指定は、文面を同
    // じまま生成元だけを 0 へ戻す。その確定状態を直接作る）。
    await rawDb
      .update(schema.waitingRequests)
      .set({ instructionAuto: 0 })
      .where(eq(schema.waitingRequests.itemId, id));
    // 対象が役割を失うとひもづけは外れるが、手書き文面は依頼
    // 自体の文面として残る（自動文面だけが対象と一緒に消え
    // る）。
    await Actions.updateSubtask.handler(ctx, {
      id: confA.id,
      waiting_role: "parallel",
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.targetSubtaskId).toBeNull();
    expect(reqs[0]!.instruction).toBe("確認A");
    expect(reqs[0]!.instructionAuto).toBe(0);
  });
});

describe("確認サブタスクの対応待ち自動掲載・ラウンド5（item 139 subtask 1332）", () => {
  test("S33 (高3) legacy：同じIDの確認が改題されていても、見たタイトルと違う応答は確定しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "改題された確認を見る案件", 1);
    const conf = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "新版を確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqId = item.waitingRequestId!;
    // 文面とタイトルを切り離す（文面なし・手書き扱いにする）：
    // 改題で依頼文が変わらない状態でも、提示タイトルと現在の
    // タイトルが食い違えば応答は確定しない。
    await rawDb
      .update(schema.waitingRequests)
      .set({ instruction: null, instructionAuto: 0 })
      .where(eq(schema.waitingRequests.itemId, id));
    // 本人が見たのは旧タイトル。ID・文面・方式が全て一致して
    // いても、タイトルが違うため確定しない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: reqId,
        target_version: null,
        operation_id: "op-s33-stale-title",
        presented_instruction: null,
        presented_answer_mode: "legacy",
        presented_confirmation_ids: [conf.id],
        presented_confirmation_titles: ["旧版を確認"],
      }),
    ).rejects.toThrow("タイトル");
    expect((await subtaskRow(rawDb, conf.id)).done).toBe(0);
    expect((await requestsOf(rawDb, id))[0]!.state).toBe("open");
    // 現在のタイトルどおりの提示では確定する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: reqId,
      target_version: null,
      operation_id: "op-s33-done",
      presented_instruction: null,
      presented_answer_mode: "legacy",
      presented_confirmation_ids: [conf.id],
      presented_confirmation_titles: ["新版を確認"],
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([conf.id]);
  });

  test("S34 (高3) standalone：対象が改題されていても、見た対象タイトルと違う応答は確定しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "対象が改題された単独依頼の案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const conf = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "新版を確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "内容を確認してください",
      target_version: "v1",
      target_subtask_id: conf.id,
      publish: true,
    });
    // 文面・対象IDが一致していても、見た対象タイトルが現在の
    // タイトルと違えば確定しない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: created.request_id,
        target_version: "v1",
        operation_id: "op-s34-stale-title",
        presented_instruction: "内容を確認してください",
        presented_answer_mode: "standalone",
        presented_target_subtask_id: conf.id,
        presented_target_title: "旧版を確認",
      }),
    ).rejects.toThrow("タイトル");
    expect((await subtaskRow(rawDb, conf.id)).done).toBe(0);
    // 現在の対象タイトルどおりの提示では確定し、対象だけ完了する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-s34-done",
      presented_instruction: "内容を確認してください",
      presented_answer_mode: "standalone",
      presented_target_subtask_id: conf.id,
      presented_target_title: "新版を確認",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([conf.id]);
  });

  test("S35 (高2) 確認の並べ替えで自動文面が新しい並びへ同期し、その表示で応答できる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "並べ替えで文面が同期する案件", 1);
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqId = item.waitingRequestId!;
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
    );
    // 並べ替えは順序だけの保存だが、自動文面は新しい並びへ
    // 同じ操作で同期する（同期しないと、表示の整合ゲートが
    // 二度と通らず依頼が応答不能になる）。
    await Actions.reorderSubtasks.handler(ctx, {
      item_id: id,
      ordered_ids: [confB.id, confA.id],
      expected_ordered_ids: [confA.id, confB.id],
    });
    reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認B／確認A",
    );
    // 並べ替え後の表示どおりの提示（タイトルは表示順）で応答
    // できる。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: reqId,
      target_version: null,
      operation_id: "op-s35-done",
      presented_instruction: reqs[0]!.instruction,
      presented_answer_mode: "legacy",
      presented_confirmation_ids: [confA.id, confB.id],
      presented_confirmation_titles: ["確認B", "確認A"],
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confA.id);
    expect(done.completed_subtask_ids).toContain(confB.id);
  });

  test("S36 (高2) legacy 依頼を同版の再確認登録で付け替えると、文面は集合文面で生成される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "legacy付け替えで集合文面になる案件", 1);
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してほしい",
      request_id: first.request_id,
      target_version: "v1",
      operation_id: "op-s36-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: first.request_id,
      source_operation_id: "op-s36-redo",
    });
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    // 実作業を終えると案件は対応待ちへ移り、単独依頼の文面は
    // 対象のタイトルで充填される。
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    let reqs = await requestsOf(rawDb, id);
    let open = reqs.find((r) => r.state === "open")!;
    expect(open.requestId).toBe(second.request_id);
    expect(open.instruction).toBe("確認A");
    expect(open.instructionAuto).toBe(1);
    // 個別判定で従来方式へ変える（文面・対象は保持される）。
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: second.request_id,
      answer_mode: "legacy",
    });
    // 同版の再確認登録で対象を B へ付け替える：legacy の自動
    // 文面は1件分のタイトルではなく、現在の確認集合の文面で
    // 生成される（1件分が書かれると、複数件の文面を要求する
    // 表示の整合ゲートに止められて応答不能になる）。
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: id,
      plan_id: plan.plan_id,
      target_version: "v1",
      target_subtask_id: confB.id,
    });
    expect(registered.updated_existing).toBe(true);
    reqs = await requestsOf(rawDb, id);
    open = reqs.find((r) => r.state === "open")!;
    expect(open.targetSubtaskId).toBe(confB.id);
    expect(open.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
    );
    expect(open.instructionAuto).toBe(1);
  });

  test("S37 (中1) 同版登録は、保持したひもづけ先が資格を失っていたら未掲載の依頼を掲載しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "掲載時に資格を照合する案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してほしい",
      request_id: first.request_id,
      target_version: "v1",
      operation_id: "op-s37-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: first.request_id,
      source_operation_id: "op-s37-redo",
    });
    // 同じ版の単独依頼を未掲載で作る（対象は確認A）。
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: false,
    });
    // 対象が登録前に完了する（ひもづけは保持されるが、完了対
    // 象としての資格は失われる）。
    await Actions.updateSubtask.handler(ctx, { id: confA.id, done: true });
    // ひもづけを保持したままの同版登録でも、新規掲載の場面で
    // は書き込み時点で資格を照合し、資格のない対象の依頼は
    // 掲載しない。予定は登録待ちのまま残る。
    await expect(
      Actions.registerWaitingRecheck.handler(ctx, {
        item_id: id,
        plan_id: plan.plan_id,
        target_version: "v1",
      }),
    ).rejects.toThrow("登録できませんでした");
    const reqs = await requestsOf(rawDb, id);
    const open = reqs.find((r) => r.state === "open")!;
    expect(open.requestId).toBe(second.request_id);
    expect(open.publishedAt).toBeNull();
    const plans = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: id,
    });
    expect(plans.plans[0]!.state).toBe("planned");
  });

  test("S38 getItemWaitingState は応答照合用のタイトル（表示順）と対象タイトルも返す", async () => {
    const { ctx, rawDb } = await makeHarness();
    // legacy：対象集合のタイトルは表示順で返る（並べ替えにも
    // 追随する）。対象タイトルは無い（従来方式に対象はない）。
    const id = await createRankedItem(ctx, rawDb, "状態照会にタイトルが返る案件", 1);
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.reorderSubtasks.handler(ctx, {
      item_id: id,
      ordered_ids: [confB.id, confA.id],
      expected_ordered_ids: [confA.id, confB.id],
    });
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.open_request_confirmation_titles).toEqual(["確認B", "確認A"]);
    expect(state.open_request_target_title).toBeNull();
    // standalone：対象タイトルは、対象が完了資格を持つ間だけ
    // 返り、完了したら null になる（表示側の導出と同じ規則）。
    const id2 = await createRankedItem(ctx, rawDb, "対象タイトルが返る案件", 2);
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const conf = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認X",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id2,
      target_subtask_id: conf.id,
      publish: true,
    });
    const state2 = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id2,
    });
    expect(state2.open_request_target_title).toBe("確認X");
    await Actions.updateSubtask.handler(ctx, { id: conf.id, done: true });
    const state3 = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id2,
    });
    expect(state3.open_request_target_title).toBeNull();
  });

  test("S39 (高1) standalone：対象タイトルなし（null）の提示は、再開された対象を完了しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "対象なしで預けた案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const conf = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認X",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "内容を確認してください",
      target_version: "v1",
      target_subtask_id: conf.id,
      publish: true,
    });
    // 対象を完了する：シートには対象タイトルが出ない（null）。
    await Actions.updateSubtask.handler(ctx, { id: conf.id, done: true });
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.open_request_target_title).toBeNull();
    // 同じ対象が再開される（未完了へ戻る）。
    await Actions.updateSubtask.handler(ctx, { id: conf.id, done: false });
    expect((await subtaskRow(rawDb, conf.id)).done).toBe(0);
    // 「対象タイトルなし（null）」を見て預けた応答は、再開され
    // た対象とはタイトルが食い違うため確定しない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: created.request_id,
        target_version: "v1",
        operation_id: "op-s39-stale-null",
        presented_instruction: "内容を確認してください",
        presented_answer_mode: "standalone",
        presented_target_subtask_id: conf.id,
        presented_target_title: null,
      }),
    ).rejects.toThrow("タイトル");
    expect((await subtaskRow(rawDb, conf.id)).done).toBe(0);
    expect((await requestsOf(rawDb, id))[0]!.state).toBe("open");
    // 現在の対象タイトルどおりの提示では確定する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-s39-done",
      presented_instruction: "内容を確認してください",
      presented_answer_mode: "standalone",
      presented_target_subtask_id: conf.id,
      presented_target_title: "確認X",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toEqual([conf.id]);
  });

  test("S40 (高2) 確認の並べ替えを往復しても自動文面は最終の並びと一致し応答できる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createRankedItem(ctx, rawDb, "並べ替え往復で文面が一致する案件", 1);
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item = await itemRow(rawDb, id);
    const reqId = item.waitingRequestId!;
    await Actions.reorderSubtasks.handler(ctx, {
      item_id: id,
      ordered_ids: [confB.id, confA.id],
      expected_ordered_ids: [confA.id, confB.id],
    });
    await Actions.reorderSubtasks.handler(ctx, {
      item_id: id,
      ordered_ids: [confA.id, confB.id],
      expected_ordered_ids: [confB.id, confA.id],
    });
    const reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
    );
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: reqId,
      target_version: null,
      operation_id: "op-s40-done",
      presented_instruction: reqs[0]!.instruction,
      presented_answer_mode: "legacy",
      presented_confirmation_ids: [confA.id, confB.id],
      presented_confirmation_titles: ["確認A", "確認B"],
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confA.id);
    expect(done.completed_subtask_ids).toContain(confB.id);
  });

  test("S41 (高2) 方式変更だけでも自動文面は新しい方式の形へ同じ更新で確定する", async () => {
    const { ctx, rawDb } = await makeHarness();
    // standalone（対象A・自動文面は対象タイトル）→ legacy：
    // 文面は確認集合の文面へ切り替わる。
    const id = await createRankedItem(ctx, rawDb, "方式変更で文面が切り替わる案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await rawDb
      .update(schema.waitingRequests)
      .set({ instruction: "確認A", instructionAuto: 1 })
      .where(eq(schema.waitingRequests.itemId, id));
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      answer_mode: "legacy",
    });
    let reqs = await requestsOf(rawDb, id);
    let open = reqs.find((r) => r.state === "open")!;
    expect(open.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
    );
    expect(open.instructionAuto).toBe(1);
    // 新しい方式の表示どおりに応答できる。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-s41-done",
      presented_instruction: open.instruction,
      presented_answer_mode: "legacy",
      presented_confirmation_ids: [confA.id, confB.id],
      presented_confirmation_titles: ["確認A", "確認B"],
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confA.id);
    expect(done.completed_subtask_ids).toContain(confB.id);

    // legacy（自動文面は集合文面・対象なし）→ standalone：
    // 対象のない単独依頼に集合文面は残らない。
    const id2 = await createRankedItem(ctx, rawDb, "legacyからstandaloneへ変える案件", 2);
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const item2 = await itemRow(rawDb, id2);
    expect(item2.status).toBe("対応待ち");
    reqs = await requestsOf(rawDb, id2);
    expect(reqs[0]!.instruction).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
    );
    expect(reqs[0]!.instructionAuto).toBe(1);
    await Actions.setWaitingRequestAnswerMode.handler(ctx, {
      item_id: id2,
      request_id: item2.waitingRequestId!,
      answer_mode: "standalone",
    });
    reqs = await requestsOf(rawDb, id2);
    open = reqs.find((r) => r.state === "open")!;
    expect(open.targetSubtaskId).toBeNull();
    expect(open.instruction).toBeNull();
    expect(open.instructionAuto).toBe(0);
  });

  test("S42 (中1) publishWaitingRequest は対象の資格がない依頼を掲載しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 対象が完了した未掲載依頼は掲載できない。
    const id = await createRankedItem(ctx, rawDb, "完了対象を掲載しない案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認してください",
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: false,
    });
    await Actions.updateSubtask.handler(ctx, { id: confA.id, done: true });
    await expect(
      Actions.publishWaitingRequest.handler(ctx, {
        item_id: id,
        request_id: first.request_id,
      }),
    ).rejects.toThrow("対象サブタスクは未完了の確認");
    let reqs = await requestsOf(rawDb, id);
    expect(reqs[0]!.publishedAt).toBeNull();

    // 対象が役割を失った未掲載依頼も掲載できない。
    const id2 = await createRankedItem(ctx, rawDb, "役割喪失対象を掲載しない案件", 2);
    await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id2,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id2,
      instruction: "確認してください",
      target_version: "v1",
      target_subtask_id: confB.id,
      publish: false,
    });
    await rawDb
      .update(schema.subtasks)
      .set({ waitingRole: "parallel" })
      .where(eq(schema.subtasks.id, confB.id));
    await expect(
      Actions.publishWaitingRequest.handler(ctx, {
        item_id: id2,
        request_id: second.request_id,
      }),
    ).rejects.toThrow("対象サブタスクは未完了の確認");
    reqs = await requestsOf(rawDb, id2);
    expect(reqs[0]!.publishedAt).toBeNull();

    // 資格のある対象の未掲載依頼は従来どおり掲載できる。
    const id3 = await createRankedItem(ctx, rawDb, "資格あり対象を掲載する案件", 3);
    await Actions.createSubtask.handler(ctx, {
      item_id: id3,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confC = await Actions.createSubtask.handler(ctx, {
      item_id: id3,
      title: "確認C",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const third = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id3,
      instruction: "確認してください",
      target_version: "v1",
      target_subtask_id: confC.id,
      publish: false,
    });
    const published = await Actions.publishWaitingRequest.handler(ctx, {
      item_id: id3,
      request_id: third.request_id,
    });
    expect(published.published).toBe(true);
    expect(published.already_published).toBe(false);
  });

  test("S43 (高1) 同版の付け替えと改題が交差しても、改題前の自動文面は確定しない", async () => {
    const h = await makeHarness();
    const { ctx, rawDb } = h;
    const id = await createRankedItem(ctx, rawDb, "付け替えと改題が交差する案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // 再確認の予定を用意する（v1 依頼への「やり直し」から）。
    const v1 = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "v1 を確認してください",
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してください",
      request_id: v1.request_id,
      target_version: "v1",
      operation_id: "op-s43-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: v1.request_id,
      source_operation_id: "op-s43-redo",
    });
    // 同版更新の対象になる open 依頼（単独・対象A・自動文面は
    // 対象のタイトル）。
    const open = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v2",
      target_subtask_id: confA.id,
      publish: true,
    });
    await rawDb
      .update(schema.waitingRequests)
      .set({ instruction: "確認A", instructionAuto: 1 })
      .where(eq(schema.waitingRequests.requestId, open.request_id));

    // 後発の登録は「対象Bのタイトル＝確認B」で自動文面を生成し
    // 終えている。確定バッチの直前に B が改題されると、改題時
    // 点の依頼はまだ A を指しているため改題側の追随でも直らな
    // い。書き込み時点のタイトル照合が無ければ、旧タイトルの
    // まま付け替えが確定してしまう（7回目レビュー指摘・高1）。
    h.interfereBeforeBatchOnce(async () => {
      await Actions.updateSubtask.handler(ctx, {
        id: confB.id,
        title: "確認B（改題）",
      });
    });
    await expect(
      Actions.registerWaitingRecheck.handler(h.wrappedCtx, {
        item_id: id,
        plan_id: plan.plan_id,
        target_version: "v2",
        target_subtask_id: confB.id,
      }),
    ).rejects.toThrow("競合により登録できませんでした");

    // 登録は確定していない：依頼は対象A・自動文面「確認A」の
    // まま、予定は登録待ちのまま。
    const reqs = await requestsOf(rawDb, id);
    const cur = reqs.find((r) => r.requestId === open.request_id)!;
    expect(cur.state).toBe("open");
    expect(cur.targetSubtaskId).toBe(confA.id);
    expect(cur.instruction).toBe("確認A");
    expect(cur.instructionAuto).toBe(1);
    const plans = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: id,
      state: "planned",
    });
    expect(plans.plans).toHaveLength(1);
  });

  test("S44 (高2) 方式変更と同版の付け替えが交差しても、対象と文面が食い違う単独依頼は確定しない", async () => {
    const h = await makeHarness();
    const { ctx, rawDb } = h;
    const id = await createRankedItem(ctx, rawDb, "方式変更と付け替えが交差する案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // 干渉側の再確認登録のための予定（v0 依頼への「やり直し」）。
    const v0 = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "v0 を確認してください",
      target_version: "v0",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してください",
      request_id: v0.request_id,
      target_version: "v0",
      operation_id: "op-s44-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: v0.request_id,
      source_operation_id: "op-s44-redo",
    });
    // 判定対象の依頼：対象Aを保持した legacy（自動文面は集合
    // 文面）。
    const target = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    const setText =
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B";
    await rawDb
      .update(schema.waitingRequests)
      .set({
        answerMode: "legacy",
        instruction: setText,
        instructionAuto: 1,
      })
      .where(eq(schema.waitingRequests.requestId, target.request_id));

    // 後発の方式変更は「対象A・文面はAのタイトル」で組み立て
    // 終えている。確定バッチの直前に、同版の再確認登録が対象
    // をBへ付け替える（従来方式の集合文面と生成元は同じまま
    // のため、方式変更のガードはAの資格とタイトルは確認する
    // が、依頼が現在もAを指していることは確認しない）。書き
    // 込み時点の対象照合が無ければ、対象B・文面「確認A」の単
    // 独依頼が確定してしまう（7回目レビュー指摘・高2）。
    h.interfereBeforeBatchOnce(async () => {
      await Actions.registerWaitingRecheck.handler(ctx, {
        item_id: id,
        plan_id: plan.plan_id,
        target_version: "v1",
        target_subtask_id: confB.id,
      });
    });
    await expect(
      Actions.setWaitingRequestAnswerMode.handler(h.wrappedCtx, {
        item_id: id,
        request_id: target.request_id,
        answer_mode: "standalone",
      }),
    ).rejects.toThrow("競合により");

    // 方式変更は確定していない：方式は legacy のまま、対象は
    // 干渉側の登録でBへ移り、文面は集合文面のまま（対象B・文
    // 面「確認A」の単独依頼にはなっていない）。
    const reqs = await requestsOf(rawDb, id);
    const cur = reqs.find((r) => r.requestId === target.request_id)!;
    expect(cur.answerMode).toBe("legacy");
    expect(cur.targetSubtaskId).toBe(confB.id);
    expect(cur.instruction).toBe(setText);
  });

  test("S45 (中1) 掲載と付け替えが交差しても、資格を確認した対象と違う対象の依頼は掲載されない", async () => {
    const h = await makeHarness();
    const { ctx, rawDb } = h;
    const id = await createRankedItem(ctx, rawDb, "掲載と付け替えが交差する案件", 1);
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // 干渉側の付け替えのための予定（v0 依頼への「やり直し」）。
    const v0 = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "v0 を確認してください",
      target_version: "v0",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "直してください",
      request_id: v0.request_id,
      target_version: "v0",
      operation_id: "op-s45-redo",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: v0.request_id,
      source_operation_id: "op-s45-redo",
    });
    // 掲載対象の依頼：未掲載・対象A。
    const target = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認してください",
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: false,
    });

    // 後発の掲載は「対象Aの資格あり」まで読み終えている。確
    // 定書き込みの直前に、同版の再確認登録が対象をBへ付け替
    // えて掲載し、続けて取り下げ、その間にBが完了する。掲載
    // の確定条件が読み取り時点の対象の資格だけだと、未掲載に
    // 戻った同じ依頼をAの資格で掲載できてしまう（7回目レ
    // ビュー指摘・中1）。
    h.interfereBeforeUpdateOnce(async () => {
      await Actions.registerWaitingRecheck.handler(ctx, {
        item_id: id,
        plan_id: plan.plan_id,
        target_version: "v1",
        target_subtask_id: confB.id,
      });
      await Actions.unpublishWaitingRequest.handler(ctx, {
        item_id: id,
        request_id: target.request_id,
      });
      await Actions.updateSubtask.handler(ctx, {
        id: confB.id,
        done: true,
      });
    });
    await expect(
      Actions.publishWaitingRequest.handler(h.wrappedCtx, {
        item_id: id,
        request_id: target.request_id,
      }),
    ).rejects.toThrow("対象サブタスクは未完了の確認");

    // 掲載されていない：対象はB（完了済み）のまま、
    // publishedAt は null のまま。
    const reqs = await requestsOf(rawDb, id);
    const cur = reqs.find((r) => r.requestId === target.request_id)!;
    expect(cur.targetSubtaskId).toBe(confB.id);
    expect(cur.publishedAt).toBeNull();
  });

  test("S46 方式変更が付け替えより先に確定したら、旧方式の文面で依頼も予定も更新しない", async () => {
    const h = await makeHarness();
    const { ctx, rawDb } = h;
    const id = await createRankedItem(
      ctx,
      rawDb,
      "方式変更が先に確定する案件",
      1,
    );
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
      people: "Muse サブエージェント 1",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      waiting_role: "confirmation",
    });
    const confB = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      waiting_role: "confirmation",
    });
    const original = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v1",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      request_id: original.request_id,
      target_version: "v1",
      operation_id: "op-s46-redo",
      comment: "直してください",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: id,
      source_request_id: original.request_id,
      source_operation_id: "op-s46-redo",
    });
    const target = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_version: "v2",
      target_subtask_id: confA.id,
      publish: true,
    });
    await Actions.updateSubtask.handler(ctx, {
      id: confA.id,
      people: "オーナー",
    });
    const registration = {
      item_id: id,
      plan_id: plan.plan_id,
      target_version: "v2",
      target_subtask_id: confB.id,
    };

    h.interfereBeforeBatchOnce(async () => {
      await Actions.setWaitingRequestAnswerMode.handler(ctx, {
        item_id: id,
        request_id: target.request_id,
        answer_mode: "legacy",
      });
    });
    await expect(
      Actions.registerWaitingRecheck.handler(h.wrappedCtx, registration),
    ).rejects.toThrow("競合により登録できませんでした");

    const setText =
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B";
    const req = (await requestsOf(rawDb, id)).find(
      (r) => r.requestId === target.request_id,
    );
    expect(req).toMatchObject({
      answerMode: "legacy",
      targetSubtaskId: confA.id,
      instruction: setText,
      instructionAuto: 1,
    });
    const pending = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: id,
      state: "planned",
    });
    expect(pending.plans).toHaveLength(1);
    expect(pending.plans[0]?.plan_id).toBe(plan.plan_id);

    expect(await Actions.registerWaitingRecheck.handler(ctx, registration))
      .toMatchObject({ plan_id: plan.plan_id, updated_existing: true });
    const retried = (await requestsOf(rawDb, id)).find(
      (r) => r.requestId === target.request_id,
    );
    expect(retried).toMatchObject({
      answerMode: "legacy",
      targetSubtaskId: confB.id,
      instruction: setText,
    });
  });

  test("S47 空欄の自動充填が方式変更に先行したら、新方式の文面を組み立て直す", async () => {
    const h = await makeHarness();
    const { ctx, rawDb } = h;
    const id = await createRankedItem(
      ctx,
      rawDb,
      "自動充填が先に確定する案件",
      1,
    );
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
    });
    const confA = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認A",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "確認B",
      waiting_role: "confirmation",
    });
    const target = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      target_subtask_id: confA.id,
      publish: true,
    });
    expect((await requestsOf(rawDb, id))[0]).toMatchObject({
      instruction: null,
      instructionAuto: 0,
    });

    h.interfereBeforeBatchOnce(async () => {
      await Actions.updateSubtask.handler(ctx, {
        id: confA.id,
        people: "オーナー",
      });
      expect((await requestsOf(rawDb, id))[0]).toMatchObject({
        answerMode: "standalone",
        instruction: "確認A",
        instructionAuto: 1,
      });
    });
    expect(
      await Actions.setWaitingRequestAnswerMode.handler(h.wrappedCtx, {
        item_id: id,
        request_id: target.request_id,
        answer_mode: "legacy",
      }),
    ).toMatchObject({ ok: true, answer_mode: "legacy", already: false });
    expect((await requestsOf(rawDb, id))[0]).toMatchObject({
      answerMode: "legacy",
      instruction:
        "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
      instructionAuto: 1,
    });
    const [judgment] = await rawDb
      .select()
      .from(schema.waitingRequestModeJudgments)
      .where(eq(schema.waitingRequestModeJudgments.requestId, target.request_id));
    expect(judgment?.answerMode).toBe("legacy");
  });

  test("S48 方式変更が競合で0行なら、先に確定した判定の記録時刻は変わらない", async () => {
    const h = await makeHarness();
    const { ctx, rawDb } = h;
    const id = await createRankedItem(
      ctx,
      rawDb,
      "同じ方式の判定が競合する案件",
      1,
    );
    const target = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
    });
    const args = {
      item_id: id,
      request_id: target.request_id,
      answer_mode: "legacy" as const,
    };
    const judgmentRow = schema.waitingRequestModeJudgments;
    const readJudgment = async () =>
      (await rawDb
        .select()
        .from(judgmentRow)
        .where(eq(judgmentRow.requestId, target.request_id)))[0];
    // Date の分解能に依存せず、後発が時刻を書いたかを区別する。
    const winnerJudgedAt = new Date("2033-12-18T00:00:00.000Z");
    h.interfereBeforeBatchOnce(async () => {
      await Actions.setWaitingRequestAnswerMode.handler(ctx, args);
      await rawDb
        .update(judgmentRow)
        .set({ judgedAt: winnerJudgedAt })
        .where(eq(judgmentRow.requestId, target.request_id));
    });

    await expect(
      Actions.setWaitingRequestAnswerMode.handler(h.wrappedCtx, args),
    ).rejects.toThrow("競合により");
    const judgment = await readJudgment();
    expect(judgment?.answerMode).toBe("legacy");
    expect(judgment?.judgedAt.getTime()).toBe(winnerJudgedAt.getTime());
  });
});
