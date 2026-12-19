// 確認依頼のライフサイクル台帳（waiting_requests）の回帰テスト
// （item 178 実装ステップ1、subtask 871、2026-11-21）。
//
// 固定する不変条件：
// - 依頼レコードの作成は、案件が対応待ちに入る書き込みと同じ
//   書き込みの中で確定する（直接作成／updateItem 遷移／guide42
//   の自動遷移の3経路すべて）。
// - 「済み」「やり直し」の解決は、応答記録と同じバッチで依頼を
//   resolved にし、解決操作IDと種類（done／redo）を残す。
// - 二重応答（同じ操作IDの再送／消費済み依頼への別操作IDの応答）
//   では、依頼レコードは1回だけ・元の操作IDで resolved のまま。
// - 応答なしに依頼が終わると closed になる（手動解除・結果待ち
//   への遷移）。resolved を closed で上書きしない。
// - 親案件の完了条件（Codexと確認済みの規則）：「済み」処理後に
//   未完了サブタスクが0件なら親を完了にする。確認タスクが事前に
//   完了していた案件・サブタスクが無い案件も完了し、未完了が
//   残る案件は完了にならない。
// - 一覧の waiting_request には未解決（open）の依頼だけが載り、
//   解決済みの依頼は表示対象から外れる。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { asc, eq } from "drizzle-orm";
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
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "waiting-requests-test",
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

async function requestsOf(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.itemId, itemId))
    .orderBy(asc(schema.waitingRequests.id));
}

async function itemRow(db: Db, id: number) {
  const [row] = await db
    .select({
      status: schema.items.status,
      waitingRequestId: schema.items.waitingRequestId,
    })
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return row!;
}

async function summaryItem(ctx: Ctx, id: number) {
  const summary = await Actions.listSummary.handler(ctx, {
    now_local: "2026-11-21T16:30:00",
    now_ms: 1795246200000,
    today_start_local: "2026-11-21T00:00:00",
    today_end_local: "2026-11-21T23:59:59",
    report_seen_ms: 0,
  });
  return summary.items.find((i) => i.id === id)!;
}

describe("waiting_requests のライフサイクル", () => {
  test("直接作成：対応待ちで作ると open レコードが同じ書き込みで生まれる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "直接作成の依頼",
      status: "対応待ち",
    });
    const item = await itemRow(rawDb, id);
    expect(item.waitingRequestId).toBeTruthy();
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("open");
    expect(reqs[0]!.kind).toBe("confirmation");
    expect(reqs[0]!.requestId).toBe(item.waitingRequestId!);
    expect(reqs[0]!.resolvedOperationId).toBeNull();

    // 一覧には未解決の依頼として載る。
    const s = await summaryItem(ctx, id);
    expect(s.waiting_request?.request_id).toBe(reqs[0]!.requestId);
    expect(s.waiting_request?.state).toBe("open");
  });

  test("updateItem 遷移：入ると open、ID提示で解除すると closed になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "遷移の依頼",
      status: null,
    });
    expect(await requestsOf(rawDb, id)).toHaveLength(0);

    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("open");
    expect(reqs[0]!.requestId).toBe(item.waitingRequestId!);

    await Actions.updateItem.handler(ctx, {
      id,
      status: null,
      waiting_request_id: item.waitingRequestId,
    });
    const after = await requestsOf(rawDb, id);
    expect(after).toHaveLength(1);
    expect(after[0]!.state).toBe("closed");
    expect(after[0]!.resolvedOperationId).toBeNull();
    expect(after[0]!.resolvedKind).toBeNull();
    expect((await summaryItem(ctx, id)).waiting_request).toBeNull();
  });

  test("guide42 自動遷移：残りが確認だけになると対応待ち＋open レコードになる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "自動遷移の依頼",
      status: null,
    });
    const work = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実作業",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面で確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.updateSubtask.handler(ctx, { id: work.id, done: true });
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("open");
    expect(reqs[0]!.requestId).toBe(item.waitingRequestId!);
  });

  test("済み：依頼が resolved（done）になり、確認のみの案件は親も完了する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "済みで解決する依頼",
      status: "対応待ち",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面で確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-wr-done-1",
    });
    expect(done.status).toBe("完了");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("resolved");
    expect(reqs[0]!.resolvedKind).toBe("done");
    expect(reqs[0]!.resolvedOperationId).toBe("op-wr-done-1");
    expect(reqs[0]!.resolvedAt).not.toBeNull();
    // 解決済みの依頼は表示対象から外れる。
    expect((await summaryItem(ctx, id)).waiting_request).toBeNull();
  });

  test("親完了の一般化：サブタスクが無い案件も、済みで完了になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "サブタスク無しの依頼",
      status: "対応待ち",
    });
    const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-wr-done-nosub",
    });
    expect(done.completed_subtask_ids).toEqual([]);
    expect(done.status).toBe("完了");
    expect((await itemRow(rawDb, id)).status).toBe("完了");
  });

  test("親完了の一般化：確認タスクが事前に完了済みでも、済みで親が完了する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "事前完了の依頼",
      status: null,
    });
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面で確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    // 確認タスクを作った時点で、残りが確認だけのため案件はすで
    // に対応待ちへ移っている（item 139 subtask 1244：createSubtask
    // の確定後にも guide42 の再評価が走る）。確認タスクを先に手
    // で完了させても（未完了が0件になっても）対応待ちのまま。
    await Actions.updateSubtask.handler(ctx, { id: sub.id, done: true });
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
    const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-wr-done-predone",
    });
    // 今回の済みでは何も完了していないが、未完了が0件なので
    // 親は完了する（一般化前の条件ではキューに戻っていた）。
    expect(done.completed_subtask_ids).toEqual([]);
    expect(done.status).toBe("完了");
  });

  test("未完了が残る案件は、済みでも親は完了にならず、依頼は resolved になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "残作業がある依頼",
      status: "対応待ち",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面で確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "回答後に進める作業",
      waiting_role: "parallel",
    });
    const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-wr-done-remain",
    });
    expect(done.status).toBeNull();
    expect((await itemRow(rawDb, id)).status).toBeNull();
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("resolved");
  });

  test("やり直し：依頼が resolved（redo）になり、コメントがメモに残る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "やり直しで解決する依頼",
      status: "対応待ち",
    });
    const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "表示がかぶっています",
      request_id: requestId,
      target_version: null,
      operation_id: "op-wr-redo-1",
    });
    expect(redo.ok).toBe(true);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("resolved");
    expect(reqs[0]!.resolvedKind).toBe("redo");
    expect(reqs[0]!.resolvedOperationId).toBe("op-wr-redo-1");
    expect((await summaryItem(ctx, id)).waiting_request).toBeNull();
  });

  test("二重応答の無害化：再送は再生され、別操作IDの再応答は依頼を変えない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "二重応答の依頼",
      status: "対応待ち",
    });
    const requestId = (await itemRow(rawDb, id)).waitingRequestId!;

    // 依頼IDが違う応答は失敗し、依頼は open のまま。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: "req-does-not-match",
        target_version: null,
        operation_id: "op-wr-wrong",
      }),
    ).rejects.toThrow();
    expect((await requestsOf(rawDb, id))[0]!.state).toBe("open");

    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-wr-first",
    });
    // 同じ操作IDの再送は再生（already_recorded）され、二重に
    // 解決されない。
    const replay = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-wr-first",
    });
    expect(replay.already_recorded).toBe(true);
    // 消費済みの依頼への別操作IDの応答は失敗する。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: null,
        operation_id: "op-wr-second",
      }),
    ).rejects.toThrow();

    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("resolved");
    expect(reqs[0]!.resolvedOperationId).toBe("op-wr-first");
  });

  test("結果待ちへの遷移：依頼は resolved ではなく closed になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "結果待ちへ移る依頼",
      status: "対応待ち",
    });
    const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
    await Actions.updateItem.handler(ctx, {
      id,
      status: "結果待ち",
      waiting_request_id: requestId,
    });
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.state).toBe("closed");
    expect(reqs[0]!.resolvedOperationId).toBeNull();
  });

  test("入り直し：新しい依頼は新しいレコードになり、古い依頼は resolved のまま残る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "入り直す依頼",
      status: "対応待ち",
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "回答後に進める作業",
      waiting_role: "parallel",
    });
    const firstId = (await itemRow(rawDb, id)).waitingRequestId!;
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: firstId,
      target_version: null,
      operation_id: "op-wr-cycle-1",
    });
    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const secondId = (await itemRow(rawDb, id)).waitingRequestId!;
    expect(secondId).not.toBe(firstId);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(2);
    expect(reqs[0]!.requestId).toBe(firstId);
    expect(reqs[0]!.state).toBe("resolved");
    expect(reqs[1]!.requestId).toBe(secondId);
    expect(reqs[1]!.state).toBe("open");
    expect((await summaryItem(ctx, id)).waiting_request?.request_id).toBe(
      secondId,
    );
  });
});
