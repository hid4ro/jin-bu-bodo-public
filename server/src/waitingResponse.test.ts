// 対応待ち応答（「済み」markWaitingDone／「やり直し」
// requestWaitingRedo）の送信往復テスト（2026-11-21、subtask 863）。
// 従来経路の依頼は target_version が null（subtask 975 で必須化）。
//
// 本人の報告「PCからだけ済み・やり直しが送れない（サーバーに何も
// 届かない）」の切り分けとして、クライアントの同期エンジンが送る
// 引数そのまま（item_id／request_id／operation_id／comment）で
// サーバー側の往復が成立することを固定する：
// - 照会（getItemWaitingState）→ 書き込み → 受領確認（operation_found）
// - 同じ operation_id の再送は already_recorded で再生される
// - 依頼IDが違う書き込みは失敗し、状態を変えない
// - 受け渡し台帳（listPendingWaitingDone／Redo）に操作が載る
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
    invocationId: "waiting-response-test",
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
      statusNote: schema.items.statusNote,
      waitingRequestId: schema.items.waitingRequestId,
    })
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return row!;
}

describe("対応待ち応答の送信往復", () => {
  test("済み：照会→書き込み→受領確認→再送の再生まで成立する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "済みの往復テスト",
      status: "対応待ち",
    });
    const sub = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "実画面で確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });

    // 照会：未受領で、現在の依頼IDが返る。
    const before = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(before.operation_found).toBe(false);
    expect(before.status).toBe("対応待ち");
    const requestId = before.waiting_request_id;
    expect(requestId).toBeTruthy();

    // 依頼IDが違う書き込みは失敗し、状態を変えない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: "req-does-not-match",
        target_version: null,
        operation_id: "op-done-wrong-request",
      }),
    ).rejects.toThrow();
    expect((await itemRow(rawDb, id)).status).toBe("対応待ち");

    // 書き込み：確認サブタスクが完了し、確認専用案件は自動完了する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId!,
      target_version: null,
      operation_id: "op-done-1",
    });
    expect(done.ok).toBe(true);
    expect(done.already_recorded).toBe(false);
    expect(done.completed_subtask_ids).toContain(sub.id);
    expect(done.status).toBe("完了");

    // 受領確認：同じ operation_id で operation_found が返る。
    const after = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
      operation_id: "op-done-1",
    });
    expect(after.operation_found).toBe(true);
    expect(after.operation_kind).toBe("done");

    // 再送は記録を再生し、二重処理にならない。
    const replay = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId!,
      target_version: null,
      operation_id: "op-done-1",
    });
    expect(replay.already_recorded).toBe(true);

    // 受け渡し台帳に載る。
    const pending = await Actions.listPendingWaitingDone.handler(ctx, {});
    expect(
      pending.operations.some((o) => o.operation_id === "op-done-1"),
    ).toBe(true);
  });

  test("やり直し：コメントが状態メモへ残り、台帳に載り、再送は再生される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "やり直しの往復テスト",
      status: "対応待ち",
    });
    const before = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    const requestId = before.waiting_request_id;
    expect(requestId).toBeTruthy();

    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "ハンドルが掴めません",
      request_id: requestId!,
      target_version: null,
      operation_id: "op-redo-1",
    });
    expect(redo.ok).toBe(true);
    expect(redo.already_recorded).toBe(false);

    const row = await itemRow(rawDb, id);
    expect(row.status).toBeNull();
    expect(row.statusNote).toContain("ハンドルが掴めません");

    const after = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
      operation_id: "op-redo-1",
    });
    expect(after.operation_found).toBe(true);
    expect(after.operation_kind).toBe("redo");
    expect(after.operation_comment).toBe("ハンドルが掴めません");

    // 同じコメントの再送は再生、違うコメントの再送はエラー。
    const replay = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "ハンドルが掴めません",
      request_id: requestId!,
      target_version: null,
      operation_id: "op-redo-1",
    });
    expect(replay.already_recorded).toBe(true);
    await expect(
      Actions.requestWaitingRedo.handler(ctx, {
        item_id: id,
        comment: "別のコメント",
        request_id: requestId!,
        target_version: null,
        operation_id: "op-redo-1",
      }),
    ).rejects.toThrow();

    const pending = await Actions.listPendingWaitingRedo.handler(ctx, {});
    const op = pending.operations.find(
      (o) => o.operation_id === "op-redo-1",
    );
    expect(op).toBeDefined();
    expect(op!.comment).toBe("ハンドルが掴めません");
  });
});
