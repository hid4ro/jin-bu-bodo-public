// 解決済み応答の読み返し（item 139 subtask 1818、2026-11-29）。
//
// sub 1816 の調査で確定した構造的問題への回帰テスト：「済」コ
// メントの保存先は waiting_operations.comment だけで、解決後
// にエージェント側が読み返す通常経路が無かった（operation_id
// は端末発行でエージェントは持ち得ない）。getItemWaitingState
// と listItemDetail が返す latest_waiting_response（最新の解
// 決済み応答の種別・コメント・解決時刻）で読み返せることを固
// 定する。あわせて、応答の取り消し（revertWaitingResponse）で
// 読み返し対象から外れることも固定する。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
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
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "waiting-latest-response-test",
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

// 対応待ち案件（確認サブタスク＋実作業サブタスク）を作る。実
// 作業が残るため、「済」でも親は完了せずキューへ戻る。
async function makeWaitingItem(ctx: Ctx) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title: "最新応答の読み返しテスト",
    status: "対応待ち",
  });
  await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "残っている実作業",
  });
  await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "実画面で確認する",
    people: "オーナー",
    waiting_role: "confirmation",
  });
  const before = await Actions.getItemWaitingState.handler(ctx, {
    item_id: id,
  });
  expect(before.waiting_request_id).toBeTruthy();
  return { id, requestId: before.waiting_request_id! };
}

describe("解決済み応答の読み返し（latest_waiting_response）", () => {
  test("応答が無ければ両アクションとも null", async () => {
    const { ctx } = await makeHarness();
    const { id } = await makeWaitingItem(ctx);
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.latest_waiting_response).toBeNull();
    const detail = await Actions.listItemDetail.handler(ctx, {
      item_id: id,
    });
    expect(detail.latest_waiting_response).toBeNull();
  });

  test("コメント付き「済み」の後、operation_id なしで読み返せる", async () => {
    const { ctx } = await makeHarness();
    const { id, requestId } = await makeWaitingItem(ctx);
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-latest-done-1",
      comment: "gitでいい",
    });
    expect(done.ok).toBe(true);

    // operation_id を渡さない照会でも、解決済み応答が読める。
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.operation_found).toBe(false);
    expect(state.latest_waiting_response).not.toBeNull();
    expect(state.latest_waiting_response!.kind).toBe("done");
    expect(state.latest_waiting_response!.comment).toBe("gitでいい");
    expect(state.latest_waiting_response!.request_id).toBe(requestId);
    expect(state.latest_waiting_response!.resolved_at).toBeTruthy();

    // listItemDetail でも同じ応答が読める。
    const detail = await Actions.listItemDetail.handler(ctx, {
      item_id: id,
    });
    expect(detail.latest_waiting_response).not.toBeNull();
    expect(detail.latest_waiting_response!.kind).toBe("done");
    expect(detail.latest_waiting_response!.comment).toBe("gitでいい");
    expect(detail.latest_waiting_response!.request_id).toBe(requestId);
  });

  test("コメントなしの「済み」は comment=null で返る", async () => {
    const { ctx } = await makeHarness();
    const { id, requestId } = await makeWaitingItem(ctx);
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-latest-done-nocomment",
    });
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.latest_waiting_response).not.toBeNull();
    expect(state.latest_waiting_response!.kind).toBe("done");
    expect(state.latest_waiting_response!.comment).toBeNull();
  });

  test("新しい依頼への「やり直し」が最新の応答になる", async () => {
    const { ctx } = await makeHarness();
    const { id, requestId } = await makeWaitingItem(ctx);
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-latest-first-done",
      comment: "最初の回答",
    });
    // 実作業が残っているため案件はキュー内（status null）に戻
    // る。そこへ新しい単独依頼を出して「やり直し」で答える。
    const confirm2 = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "直ったか確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "直ったか確認してください",
      target_subtask_id: confirm2.id,
      publish: true,
    });
    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "まだ直っていません",
      request_id: created.request_id,
      target_version: null,
      operation_id: "op-latest-redo-1",
    });
    expect(redo.ok).toBe(true);

    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.latest_waiting_response).not.toBeNull();
    expect(state.latest_waiting_response!.kind).toBe("redo");
    expect(state.latest_waiting_response!.comment).toBe(
      "まだ直っていません",
    );
    expect(state.latest_waiting_response!.request_id).toBe(
      created.request_id,
    );
  });

  test("応答を取り消すと読み返し対象から外れる", async () => {
    const { ctx } = await makeHarness();
    const { id, requestId } = await makeWaitingItem(ctx);
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-latest-revert-1",
      comment: "取り消す前のコメント",
    });
    const before = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(before.latest_waiting_response).not.toBeNull();

    const reverted = await Actions.revertWaitingResponse.handler(ctx, {
      item_id: id,
      operation_id: "op-latest-revert-1",
    });
    expect(reverted.ok).toBe(true);

    const after = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(after.latest_waiting_response).toBeNull();
    const detail = await Actions.listItemDetail.handler(ctx, {
      item_id: id,
    });
    expect(detail.latest_waiting_response).toBeNull();
  });

  test("listSummary でも最新の解決済み応答が同梱される（item 69 subtask 1905、D1）", async () => {
    // 詳細の確認結果ブロックは一覧の listSummary から描くため、
    // listItems だけでなく listSummary にも latest_waiting_response
    // が載ることを固定する。
    const { ctx } = await makeHarness();
    const { id, requestId } = await makeWaitingItem(ctx);
    const summaryInput = {
      now_local: "2026-11-29T12:00:00",
      now_ms: 1795408800000,
      today_start_local: "2026-11-29T00:00:00",
      today_end_local: "2026-11-29T23:59:59",
      report_seen_ms: 0,
    };
    const readSummary = async () => {
      const summary = await Actions.listSummary.handler(ctx, summaryInput);
      return summary.items.find((i) => i.id === id)!;
    };

    // 応答が無ければ null。
    expect((await readSummary()).latest_waiting_response).toBeNull();

    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-latest-summary-done",
      comment: "一覧からも読めるコメント",
    });
    const afterDone = await readSummary();
    expect(afterDone.latest_waiting_response).not.toBeNull();
    expect(afterDone.latest_waiting_response!.kind).toBe("done");
    expect(afterDone.latest_waiting_response!.comment).toBe(
      "一覧からも読めるコメント",
    );
    expect(afterDone.latest_waiting_response!.request_id).toBe(requestId);

    // 取り消すと一覧からも消える。
    await Actions.revertWaitingResponse.handler(ctx, {
      item_id: id,
      operation_id: "op-latest-summary-done",
    });
    expect((await readSummary()).latest_waiting_response).toBeNull();
  });
});
