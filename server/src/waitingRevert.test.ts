// 「済み」「やり直し」応答の取り消し（revertWaitingResponse）の
// テスト（item 139 subtask 1779、2026-11-29、本人指摘「一回済み
// かやり直し押したあと、押してない方を押し直せない」）。
//
// 固定する挙動：
// - 従来方式の「済み」を取り消すと、依頼が open に戻り、完了し
//   た確認サブタスクが未完了に戻り、案件が対応待ち＋同じ依頼ID
//   に戻る。応答記録と受け渡し台帳は消え、反対側（やり直し）で
//   応答し直せる。
// - 従来方式の「やり直し」（台帳が未処理）も対称に取り消せて、
//   「済み」で応答し直せる。
// - 「やり直し」の台帳が delivered（修正作業が開始済み）だと取
//   り消せず、状態は変わらない。
// - 「済み」の台帳が delivered でも取り消せる（後続処理は照合
//   と resolve だけのため）。
// - 台帳が claim 中（10分以内）だと取り消せない。
// - 単独依頼の「済み」を取り消すと、対象サブタスクだけが未完了
//   に戻り、案件のステータスには触らない。
// - 取り消した応答より後に新しい依頼が出ている場合は取り消せ
//   ない。存在しない操作IDは失敗する。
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
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "waiting-revert-test",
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

async function itemRow(db: Db, id: number) {
  const [row] = await db
    .select({
      status: schema.items.status,
      waitingRequestId: schema.items.waitingRequestId,
      rank: schema.items.rank,
    })
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return row!;
}

async function subtaskDone(db: Db, id: number) {
  const [row] = await db
    .select({ done: schema.subtasks.done })
    .from(schema.subtasks)
    .where(eq(schema.subtasks.id, id));
  return row!.done;
}

async function requestRow(db: Db, requestId: string) {
  const [row] = await db
    .select({
      state: schema.waitingRequests.state,
      resolvedOperationId: schema.waitingRequests.resolvedOperationId,
      resolvedKind: schema.waitingRequests.resolvedKind,
    })
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.requestId, requestId));
  return row!;
}

// 対応待ちの案件（確認サブタスク1件）を作り、依頼IDを返す。
async function makeWaitingItem(ctx: Ctx, title: string) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: "対応待ち",
  });
  const sub = await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "実画面で確認する",
    people: "オーナー",
    waiting_role: "confirmation",
  });
  const state = await Actions.getItemWaitingState.handler(ctx, {
    item_id: id,
  });
  return { id, subId: sub.id, requestId: state.waiting_request_id! };
}

describe("応答の取り消し（revertWaitingResponse）", () => {
  test("従来方式の「済み」を取り消すと依頼が未解決に戻り、やり直しで応答し直せる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, subId, requestId } = await makeWaitingItem(
      ctx,
      "済みの取り消し",
    );
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-revert-done-1",
    });
    expect(done.ok).toBe(true);
    expect((await itemRow(rawDb, id)).status).toBe("完了");
    expect(await subtaskDone(rawDb, subId)).toBe(1);
    expect((await requestRow(rawDb, requestId)).state).toBe("resolved");

    const reverted = await Actions.revertWaitingResponse.handler(ctx, {
      item_id: id,
      operation_id: "op-revert-done-1",
    });
    expect(reverted.ok).toBe(true);
    expect(reverted.kind).toBe("done");
    expect(reverted.request_id).toBe(requestId);

    // 案件は対応待ち＋同じ依頼IDへ戻り、確認は未完了に戻る。
    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.waitingRequestId).toBe(requestId);
    expect(await subtaskDone(rawDb, subId)).toBe(0);
    const req = await requestRow(rawDb, requestId);
    expect(req.state).toBe("open");
    expect(req.resolvedOperationId).toBeNull();
    expect(req.resolvedKind).toBeNull();

    // 応答記録は消え、受け渡し台帳にも残らない。
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
      operation_id: "op-revert-done-1",
    });
    expect(state.operation_found).toBe(false);
    expect(state.open_request_id).toBe(requestId);
    const pendingDone = await Actions.listPendingWaitingDone.handler(ctx, {});
    expect(
      pendingDone.operations.some(
        (o) => o.operation_id === "op-revert-done-1",
      ),
    ).toBe(false);

    // 反対側（やり直し）で応答し直せる。
    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-revert-done-2",
      comment: "やっぱり直してほしい",
    });
    expect(redo.ok).toBe(true);
    const pendingRedo = await Actions.listPendingWaitingRedo.handler(ctx, {});
    expect(
      pendingRedo.operations.some(
        (o) => o.operation_id === "op-revert-done-2",
      ),
    ).toBe(true);
  });

  test("従来方式の「やり直し」（台帳が未処理）を取り消すと、済みで応答し直せる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, subId, requestId } = await makeWaitingItem(
      ctx,
      "やり直しの取り消し",
    );
    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-revert-redo-1",
      comment: "吹き出しが潰れます",
    });
    expect(redo.ok).toBe(true);
    expect((await requestRow(rawDb, requestId)).state).toBe("resolved");

    const reverted = await Actions.revertWaitingResponse.handler(ctx, {
      item_id: id,
      operation_id: "op-revert-redo-1",
    });
    expect(reverted.ok).toBe(true);
    expect(reverted.kind).toBe("redo");

    const item = await itemRow(rawDb, id);
    expect(item.status).toBe("対応待ち");
    expect(item.waitingRequestId).toBe(requestId);
    expect((await requestRow(rawDb, requestId)).state).toBe("open");
    const pendingRedo = await Actions.listPendingWaitingRedo.handler(ctx, {});
    expect(
      pendingRedo.operations.some(
        (o) => o.operation_id === "op-revert-redo-1",
      ),
    ).toBe(false);

    // 「済み」で応答し直せる（確認が完了し、案件が完了する）。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-revert-redo-2",
    });
    expect(done.ok).toBe(true);
    expect(await subtaskDone(rawDb, subId)).toBe(1);
    expect((await itemRow(rawDb, id)).status).toBe("完了");
  });

  test("「やり直し」の台帳が delivered だと取り消せず、状態は変わらない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeWaitingItem(
      ctx,
      "処理済みやり直しは取り消せない",
    );
    await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-revert-redo-delivered",
      comment: "直してほしい",
    });
    const claim = await Actions.claimWaitingRedoDeliveries.handler(ctx, {
      operation_ids: ["op-revert-redo-delivered"],
    });
    expect(claim.claimed).toHaveLength(1);
    await Actions.resolveWaitingRedoDeliveries.handler(ctx, {
      results: [
        {
          operation_id: "op-revert-redo-delivered",
          claim_token: claim.claimed[0]!.claim_token,
          outcome: "delivered",
        },
      ],
    });
    await expect(
      Actions.revertWaitingResponse.handler(ctx, {
        item_id: id,
        operation_id: "op-revert-redo-delivered",
      }),
    ).rejects.toThrow();
    expect((await requestRow(rawDb, requestId)).state).toBe("resolved");
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
      operation_id: "op-revert-redo-delivered",
    });
    expect(state.operation_found).toBe(true);
  });

  test("「済み」の台帳が delivered でも取り消せる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, subId, requestId } = await makeWaitingItem(
      ctx,
      "処理済みの済みは取り消せる",
    );
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-revert-done-delivered",
    });
    const claim = await Actions.claimWaitingDoneDeliveries.handler(ctx, {
      operation_ids: ["op-revert-done-delivered"],
    });
    expect(claim.claimed).toHaveLength(1);
    await Actions.resolveWaitingDoneDeliveries.handler(ctx, {
      results: [
        {
          operation_id: "op-revert-done-delivered",
          claim_token: claim.claimed[0]!.claim_token,
          outcome: "delivered",
        },
      ],
    });
    const reverted = await Actions.revertWaitingResponse.handler(ctx, {
      item_id: id,
      operation_id: "op-revert-done-delivered",
    });
    expect(reverted.ok).toBe(true);
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");
    expect(await subtaskDone(rawDb, subId)).toBe(0);
    expect((await requestRow(rawDb, requestId)).state).toBe("open");
  });

  test("台帳が claim 中（10分以内）だと取り消せない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeWaitingItem(ctx, "claim 中は不可");
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-revert-done-claimed",
    });
    const claim = await Actions.claimWaitingDoneDeliveries.handler(ctx, {
      operation_ids: ["op-revert-done-claimed"],
    });
    expect(claim.claimed).toHaveLength(1);
    await expect(
      Actions.revertWaitingResponse.handler(ctx, {
        item_id: id,
        operation_id: "op-revert-done-claimed",
      }),
    ).rejects.toThrow();
    expect((await requestRow(rawDb, requestId)).state).toBe("resolved");
  });

  test("単独依頼の「済み」を取り消すと対象だけが未完了に戻る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "単独依頼の取り消し",
      status: null,
    });
    // 実作業を先に作る（確認だけの状態で作ると案件が対応待ちへ
    // 移ってしまい、単独依頼が作れなくなる。既存テストの作法）。
    const other = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "別の実作業",
      people: "Muse",
    });
    const confirm = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "対象の確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: confirm.id,
      publish: true,
    });
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-revert-standalone-1",
    });
    expect(done.ok).toBe(true);
    expect(await subtaskDone(rawDb, confirm.id)).toBe(1);
    expect((await itemRow(rawDb, id)).status).toBeNull();

    const reverted = await Actions.revertWaitingResponse.handler(ctx, {
      item_id: id,
      operation_id: "op-revert-standalone-1",
    });
    expect(reverted.ok).toBe(true);
    expect(await subtaskDone(rawDb, confirm.id)).toBe(0);
    expect(await subtaskDone(rawDb, other.id)).toBe(0);
    const item = await itemRow(rawDb, id);
    expect(item.status).toBeNull();
    expect(item.waitingRequestId).toBeNull();
    expect((await requestRow(rawDb, created.request_id)).state).toBe(
      "open",
    );
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.open_request_id).toBe(created.request_id);
  });

  test("後に新しい依頼が出ている応答は取り消せない／存在しない操作IDは失敗する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "新しい依頼がある場合",
      status: null,
    });
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "残っている実作業",
    });
    const confirm = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "対象の確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認してください",
      target_subtask_id: confirm.id,
      publish: true,
    });
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: null,
      operation_id: "op-revert-old-1",
    });
    // 応答の後に、新しい依頼が発行されている。
    const newer = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "次の確認です",
      publish: true,
    });
    expect(newer.request_id).not.toBe(created.request_id);
    await expect(
      Actions.revertWaitingResponse.handler(ctx, {
        item_id: id,
        operation_id: "op-revert-old-1",
      }),
    ).rejects.toThrow();
    expect((await requestRow(rawDb, created.request_id)).state).toBe(
      "resolved",
    );
    await expect(
      Actions.revertWaitingResponse.handler(ctx, {
        item_id: id,
        operation_id: "op-does-not-exist",
      }),
    ).rejects.toThrow();
  });
});
