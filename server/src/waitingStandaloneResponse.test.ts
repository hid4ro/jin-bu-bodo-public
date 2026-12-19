// 単独依頼への応答（対応待ち判定リファイン実装2、subtask 975、2026-11-22）。
//
// 従来経路（案件が対応待ち）の応答は waitingResponse.test.ts で
// 固定している。こちらは単独依頼（createWaitingRequest で作り、
// 案件はキュー内のまま）の応答が、依頼ID＋対象版の照合で成立する
// ことを固定する：
// - 掲載済みの単独依頼への「済み」：確認サブタスクが完了し、依頼は
//   resolved になり、案件のステータス・順位は変わらない
// - 単独依頼への「やり直し」：コメントが状態メモへ残り、案件の
//   ステータス・順位は変わらない
// - 対象版が違う書き込みは失敗し、依頼は open＋掲載のまま、操作
//   記録も残らない
// - 未掲載の単独依頼への応答は失敗する
// - 旧依頼IDでの応答は失敗し、新しい依頼IDでは成功する
// - 同じ operation_id の再送で対象版が違うとエラーになる
// - 解決済み依頼への別 operation_id での応答は失敗する
// - getItemWaitingState は単独依頼の open_request_id／target_version を返す
//
// レビュー指摘3件の修正（item 139 subtask 1067、2026-11-22、
// Codexの完成品レビュー）は同じファイルで固定する：
// - 対象のひもづけ（指摘1・高）：単独依頼への「済」は、依頼の
//   target_subtask_id だけを完了し、別の確認サブタスクには触らない。
//   ひもづけ無しの単独依頼への「済」は依頼だけを解決し、サブタスクは
//   完了しない
// - 常設ミッション（指摘2・高）：残数が正のまま最後の確認に「済」を
//   押しても、案件の状態と順位は維持される
// - 再送の版照合（指摘3・中）：再送は応答記録（waiting_operations）の
//   対象版で照合する。依頼の版が後から変わっても、依頼レコードが削除
//   されても、確定時の版での再送だけが再生される
//
// 再レビュー指摘2件の修正（item 139 subtask 1071、2026-11-22、
// Codexの再レビュー）も同じファイルで固定する：
// - 対象なしの親完了（指摘1・高）：対象サブタスクのない単独依頼への
//   「済」は、未完了がもともと0件でも親案件を完了にしない。親の自動
//   完了は、この応答で対象サブタスクを実際に完了し、未完了がゼロに
//   なった場合に限る
// - 版の記録済みフラグ（指摘2・中）：版を記録済みかどうかを
//   waiting_operations.target_version_recorded で別に保持し、記録済み
//   なら NULL も「版なし」の確定値として照合する。版なしの新規応答は、
//   依頼を削除した後も null の再送だけが成功し、版ありの再送は失敗する
//
// INBOX ステージ3（2026-11-27、subtask 1632）も同じファイルで固定する：
// - 済みコメント：任意のコメントが waiting_operations.comment に残り、
//   status_note には混ざらない。同じコメントの再送は再生、違う
//   コメントの再送はエラー。空文字・空白だけは null として扱う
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
    invocationId: "waiting-standalone-response-test",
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
      rank: schema.items.rank,
    })
    .from(schema.items)
    .where(eq(schema.items.id, id));
  return row!;
}

async function requestRow(db: Db, requestId: string) {
  const [row] = await db
    .select({
      state: schema.waitingRequests.state,
      publishedAt: schema.waitingRequests.publishedAt,
      targetVersion: schema.waitingRequests.targetVersion,
      targetSubtaskId: schema.waitingRequests.targetSubtaskId,
    })
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.requestId, requestId));
  return row!;
}

async function subtaskDone(db: Db, id: number) {
  const [row] = await db
    .select({ done: schema.subtasks.done })
    .from(schema.subtasks)
    .where(eq(schema.subtasks.id, id));
  return row!.done === 1;
}

async function operationRow(db: Db, operationId: string) {
  const [row] = await db
    .select({ operationId: schema.waitingOperations.operationId })
    .from(schema.waitingOperations)
    .where(eq(schema.waitingOperations.operationId, operationId));
  return row;
}

// 作業中（キュー内）の案件に、掲載済みの単独依頼を作る。確認
// サブタスクのほかに未完了の実作業サブタスクを残すので、「済み」
// でも親案件は完了しない（status null・順位保持の確認用）。
// subtask 1067 から、単独依頼には対象の確認サブタスクをひもづける
// のが正しい作り方のため、bindTarget が true（既定）のときは
// target_subtask_id に確認サブタスクを指定して作る。false のときは
// ひもづけ無し（旧来の作り方の再現・1067 の対象外ケース用）で作る。
// 確認サブタスクの行を直接入れる（createSubtask 経由では、確認
// だけの案件は作った時点で対応待ちへ移るため、「順位付き・確認
// だけ」の前提を作れないテストで使う。write_token は固有値を入れ
// ておく）。
async function insertConfirmationSubtaskDirect(
  db: LibSQLDatabase<typeof schema>,
  itemId: number,
  title = "実画面で確認する",
) {
  const [row] = await db
    .insert(schema.subtasks)
    .values({
      itemId,
      title,
      people: "オーナー",
      waitingRole: "confirmation",
      done: 0,
      writeToken: crypto.randomUUID(),
    })
    .returning({ id: schema.subtasks.id });
  return row!.id;
}

async function makeStandaloneItem(
  ctx: Ctx,
  rawDb: Db,
  targetVersion: string | null,
  bindTarget = true,
) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title: "単独依頼の応答テスト",
    status: null,
  });
  // 実作業を先に作る（item 139 subtask 1244：確認サブタスクだけ
  // の状態で作ると、その時点で案件が対応待ちへ移ってしまい、後
  // の単独依頼が作れなくなる。単独依頼は「実作業が残っている」
  // ことが前提のため、この順番が正しい作り方）。
  await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "残っている実作業",
  });
  const confirm = await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "実画面で確認する",
    people: "オーナー",
    waiting_role: "confirmation",
  });
  const created = await Actions.createWaitingRequest.handler(ctx, {
    item_id: id,
    instruction: "実画面を確認してください",
    target_label: "進捗ボード",
    target_version: targetVersion,
    target_subtask_id: bindTarget ? confirm.id : undefined,
    publish: true,
  });
  expect(created.published).toBe(true);
  const before = await itemRow(rawDb, id);
  return { id, confirm, requestId: created.request_id, before };
}

describe("単独依頼への応答（依頼ID＋対象版照合）", () => {
  test("済み：確認サブタスク完了、依頼 resolved、案件は status null・順位保持", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, confirm, requestId, before } = await makeStandaloneItem(
      ctx,
      rawDb,
      "v3.9.21",
    );
    expect(before.status).toBeNull();
    expect(before.rank).not.toBeNull();

    // 照会：単独依頼の open_request_id／target_version が返る。
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.operation_found).toBe(false);
    expect(state.open_request_id).toBe(requestId);
    expect(state.open_request_target_version).toBe("v3.9.21");

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-done-1",
    });
    expect(done.ok).toBe(true);
    expect(done.already_recorded).toBe(false);
    expect(done.completed_subtask_ids).toContain(confirm.id);
    // 実作業が残るため親は完了せず、元のステータス（null）が返る。
    expect(done.status).toBeNull();

    const after = await itemRow(rawDb, id);
    expect(after.status).toBeNull();
    expect(after.rank).toBe(before.rank);
    expect(after.waitingRequestId).toBeNull();
    const req = await requestRow(rawDb, requestId);
    expect(req.state).toBe("resolved");

    // 照会：解決後は open_request_* が null になる。
    const stateAfter = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(stateAfter.open_request_id).toBeNull();
    expect(stateAfter.open_request_target_version).toBeNull();

    // 再送は記録を再生し、二重処理にならない。
    const replay = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-done-1",
    });
    expect(replay.already_recorded).toBe(true);

    // 受け渡し台帳に載る。
    const pending = await Actions.listPendingWaitingDone.handler(ctx, {});
    expect(
      pending.operations.some(
        (o) => o.operation_id === "op-standalone-done-1",
      ),
    ).toBe(true);
  });

  test("済みコメント：任意のコメントが操作記録に残り、status_note には混ざらない（INBOX ステージ3、subtask 1632）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(
      ctx,
      rawDb,
      "v3.9.21",
    );

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-done-comment-1",
      comment: "グローは出ませんでした",
    });
    expect(done.ok).toBe(true);
    expect(done.already_recorded).toBe(false);

    // getItemWaitingState（operation_id 指定）で読める。
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
      operation_id: "op-standalone-done-comment-1",
    });
    expect(state.operation_found).toBe(true);
    expect(state.operation_comment).toBe("グローは出ませんでした");

    // 案件の status_note には混ざらない（本人の行動は報告・メモ
    // に書かない運用）。
    const row = await itemRow(rawDb, id);
    expect(row.statusNote ?? "").not.toContain("グローは出ませんでした");

    // 同じコメントの再送は再生、違うコメントの再送はエラー。
    const replay = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-done-comment-1",
      comment: "グローは出ませんでした",
    });
    expect(replay.already_recorded).toBe(true);
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: "v3.9.21",
        operation_id: "op-standalone-done-comment-1",
        comment: "別のコメント",
      }),
    ).rejects.toThrow();
  });

  test("済みコメント：空文字・空白だけは null として記録される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(
      ctx,
      rawDb,
      "v3.9.21",
    );
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-done-comment-2",
      comment: "   ",
    });
    expect(done.ok).toBe(true);
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
      operation_id: "op-standalone-done-comment-2",
    });
    expect(state.operation_comment).toBeNull();
    // コメントなしの再送（省略）も再生される。
    const replay = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-done-comment-2",
    });
    expect(replay.already_recorded).toBe(true);
  });

  test("やり直し：コメントが状態メモへ残り、案件のステータス・順位は変わらない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId, before } = await makeStandaloneItem(
      ctx,
      rawDb,
      "v3.9.21",
    );

    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "吹き出しがはみ出しています",
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-redo-1",
    });
    expect(redo.ok).toBe(true);
    expect(redo.already_recorded).toBe(false);

    const row = await itemRow(rawDb, id);
    expect(row.status).toBeNull();
    expect(row.rank).toBe(before.rank);
    expect(row.statusNote).toContain("吹き出しがはみ出しています");
    const req = await requestRow(rawDb, requestId);
    expect(req.state).toBe("resolved");

    // 同じコメントの再送は再生、違うコメントの再送はエラー。
    const replay = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "吹き出しがはみ出しています",
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-redo-1",
    });
    expect(replay.already_recorded).toBe(true);
    await expect(
      Actions.requestWaitingRedo.handler(ctx, {
        item_id: id,
        comment: "別のコメント",
        request_id: requestId,
        target_version: "v3.9.21",
        operation_id: "op-standalone-redo-1",
      }),
    ).rejects.toThrow();

    const pending = await Actions.listPendingWaitingRedo.handler(ctx, {});
    const op = pending.operations.find(
      (o) => o.operation_id === "op-standalone-redo-1",
    );
    expect(op).toBeDefined();
    expect(op!.comment).toBe("吹き出しがはみ出しています");
  });

  test("版の不一致：提示版が違うと失敗し、依頼は open＋掲載のまま、操作記録なし", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(ctx, rawDb, "v3.9.21");

    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: "v3.9.20",
        operation_id: "op-standalone-wrong-version",
      }),
    ).rejects.toThrow();
    await expect(
      Actions.requestWaitingRedo.handler(ctx, {
        item_id: id,
        comment: "古い版への応答",
        request_id: requestId,
        target_version: "v3.9.20",
        operation_id: "op-standalone-wrong-version-redo",
      }),
    ).rejects.toThrow();

    const req = await requestRow(rawDb, requestId);
    expect(req.state).toBe("open");
    expect(req.publishedAt).not.toBeNull();
    expect(
      await operationRow(rawDb, "op-standalone-wrong-version"),
    ).toBeUndefined();
    expect(
      await operationRow(rawDb, "op-standalone-wrong-version-redo"),
    ).toBeUndefined();
    const row = await itemRow(rawDb, id);
    expect(row.status).toBeNull();

    // 正しい版では成功する。
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-right-version",
    });
    expect(done.ok).toBe(true);
  });

  test("未掲載の単独依頼への済みは失敗する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "未掲載の単独依頼テスト",
      status: null,
    });
    // 実作業を先に作る（item 139 subtask 1244：確認だけの状態で
    // 作ると対応待ちへ移ってしまい、単独依頼が作れなくなる）。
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
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "まだ納品されていません",
      target_label: "進捗ボード",
      target_version: "v3.9.21",
      // publish を渡さない＝未納品。
    });
    expect(created.published).toBe(false);

    // 照会：未掲載では open_request_* は null。
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(state.open_request_id).toBeNull();
    expect(state.open_request_target_version).toBeNull();

    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: created.request_id,
        target_version: "v3.9.21",
        operation_id: "op-standalone-unpublished",
      }),
    ).rejects.toThrow();
    const req = await requestRow(rawDb, created.request_id);
    expect(req.state).toBe("open");
    expect(req.publishedAt).toBeNull();
  });

  test("旧依頼IDでの応答は失敗し、新しい依頼IDでは成功する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(ctx, rawDb, "v3.9.21");

    // 案件を従来経路で対応待ちへ移すと、新しい依頼IDが発行され、
    // 単独依頼は superseded として閉じられる。
    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const moved = await itemRow(rawDb, id);
    expect(moved.status).toBe("対応待ち");
    expect(moved.waitingRequestId).toBeTruthy();
    expect(moved.waitingRequestId).not.toBe(requestId);
    const oldReq = await requestRow(rawDb, requestId);
    expect(oldReq.state).not.toBe("open");

    // 旧依頼IDでの応答は失敗する。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: "v3.9.21",
        operation_id: "op-standalone-old-request",
      }),
    ).rejects.toThrow();

    // 新しい依頼ID（従来経路、target_version は null）では成功する。
    const newRequestId = moved.waitingRequestId!;
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: newRequestId,
      target_version: null,
      operation_id: "op-standalone-new-request",
    });
    expect(done.ok).toBe(true);
  });

  test("単独依頼への済みで最後のサブタスクが完了したら親案件も完了になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "確認だけの単独依頼テスト",
      status: null,
    });
    // 確認だけの前提は行を直接入れて作る（createSubtask 経由で
    // は、作った時点で対応待ちへ移って単独依頼が作れなくなる）。
    // 済みで最後のサブタスクが完了し、未完了0件で親が完了する点
    // を見るのがこのテストの要点。
    const confirmId = await insertConfirmationSubtaskDirect(rawDb, id);
    const confirm = { id: confirmId };
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v3.9.21",
      // subtask 1067 から、単独依頼への「済」で確認サブタスクが完了
      // するには対象のひもづけが必要。ひもづけ無しでは依頼の解決だけ
      // になる（別テストで固定）。
      target_subtask_id: confirm.id,
      publish: true,
    });

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v3.9.21",
      operation_id: "op-standalone-last-subtask",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confirm.id);
    expect(done.status).toBe("完了");
    const row = await itemRow(rawDb, id);
    expect(row.status).toBe("完了");
    expect(row.rank).toBeNull();
  });

  test("対象外の確認サブタスクは完了しない：単独依頼の済みは対象だけ完了する（指摘1・高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "対象外の確認が残る単独依頼テスト",
      status: null,
    });
    // 実作業を先に作る（item 139 subtask 1244：確認だけの状態で
    // 作ると対応待ちへ移ってしまい、単独依頼が作れなくなる）。
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "残っている実作業",
    });
    const target = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "版Aの区境破線を確認する",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const other = await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "別機能の実施確認をする",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "版Aの区境破線を確認してください",
      target_label: "進捗ボード",
      target_version: "v3.9.21",
      target_subtask_id: target.id,
      publish: true,
    });
    const reqBefore = await requestRow(rawDb, created.request_id);
    expect(reqBefore.targetSubtaskId).toBe(target.id);

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v3.9.21",
      operation_id: "op-1067-target-only",
    });
    expect(done.ok).toBe(true);
    // 対象だけが完了し、別の確認サブタスクは未完了のまま。
    expect(done.completed_subtask_ids).toEqual([target.id]);
    expect(await subtaskDone(rawDb, target.id)).toBe(true);
    expect(await subtaskDone(rawDb, other.id)).toBe(false);
    const req = await requestRow(rawDb, created.request_id);
    expect(req.state).toBe("resolved");
    // 別の確認が残るため親案件は完了しない。
    const row = await itemRow(rawDb, id);
    expect(row.status).toBeNull();
    expect(row.rank).not.toBeNull();
  });

  test("ひもづけ無しの単独依頼への済みは依頼だけ解決しサブタスクは完了しない（指摘1・高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, confirm, requestId, before } = await makeStandaloneItem(
      ctx,
      rawDb,
      "v3.9.21",
      false,
    );
    const reqBefore = await requestRow(rawDb, requestId);
    expect(reqBefore.targetSubtaskId).toBeNull();

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-1067-no-target",
    });
    expect(done.ok).toBe(true);
    // 案件全体から確認タスクを拾う従来処理は legacy 経路だけなので、
    // ひもづけ無しの単独依頼ではサブタスクは1件も完了しない。
    expect(done.completed_subtask_ids).toEqual([]);
    expect(await subtaskDone(rawDb, confirm.id)).toBe(false);
    expect(done.status).toBeNull();
    const req = await requestRow(rawDb, requestId);
    expect(req.state).toBe("resolved");
    const row = await itemRow(rawDb, id);
    expect(row.status).toBeNull();
    expect(row.rank).toBe(before.rank);
  });

  test("対象なし・未完了0件の単独依頼への済みは親案件を完了にしない（指摘1・高、subtask 1071）", async () => {
    const { ctx, rawDb } = await makeHarness();
    // サブタスク自体が0件の案件（未完了がもともと0件）。対象のひもづけ
    // 無し・版なしの単独依頼を作る。
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "サブタスク0件の単独依頼テスト",
      status: null,
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: null,
      publish: true,
    });
    const before = await itemRow(rawDb, id);
    expect(before.status).toBeNull();
    expect(before.rank).not.toBeNull();

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: null,
      operation_id: "op-1071-no-target-zero",
    });
    expect(done.ok).toBe(true);
    // 依頼だけが解決し、サブタスクは1件も完了しない。
    expect(done.completed_subtask_ids).toEqual([]);
    // この応答で完了したサブタスクが無いため、未完了0件でも親案件は
    // 完了にならない（ステータス・順位とも維持）。
    expect(done.status).toBeNull();
    const row = await itemRow(rawDb, id);
    expect(row.status).toBeNull();
    expect(row.rank).toBe(before.rank);
    const req = await requestRow(rawDb, created.request_id);
    expect(req.state).toBe("resolved");
  });

  test("版なしの新規応答は、依頼削除後も null の再送だけが成功する（指摘2・中、subtask 1071、済み）", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 版なし（target_version null）の新規応答。
    const { id, requestId } = await makeStandaloneItem(ctx, rawDb, null);

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-1071-versionless-done",
    });
    expect(done.ok).toBe(true);

    // 依頼レコードを削除しても、版なし（null）での再送は再生され、
    // 版ありでの再送はエラーになる（新規記録の NULL は「版なし」の
    // 確定値で、旧記録のフォールバックには入らない）。
    await rawDb
      .delete(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, requestId));
    const replayNull = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-1071-versionless-done",
    });
    expect(replayNull.already_recorded).toBe(true);
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: "v3.9.21",
        operation_id: "op-1071-versionless-done",
      }),
    ).rejects.toThrow();
  });

  test("版なしの新規応答は、依頼削除後も null の再送だけが成功する（指摘2・中、subtask 1071、やり直し）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(ctx, rawDb, null);

    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "版なしのやり直し",
      request_id: requestId,
      target_version: null,
      operation_id: "op-1071-versionless-redo",
    });
    expect(redo.ok).toBe(true);

    await rawDb
      .delete(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, requestId));
    const replayNull = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "版なしのやり直し",
      request_id: requestId,
      target_version: null,
      operation_id: "op-1071-versionless-redo",
    });
    expect(replayNull.already_recorded).toBe(true);
    await expect(
      Actions.requestWaitingRedo.handler(ctx, {
        item_id: id,
        comment: "版なしのやり直し",
        request_id: requestId,
        target_version: "v3.9.21",
        operation_id: "op-1071-versionless-redo",
      }),
    ).rejects.toThrow();
  });

  test("常設ミッションは残数が正のまま最後の確認に済を押しても完了しない（指摘2・高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "常設ミッションの単独依頼テスト",
      status: null,
    });
    // 確認だけの前提は行を直接入れて作る（createSubtask 経由で
    // は、作った時点で対応待ちへ移って単独依頼が作れなくなる。
    // 実作業を足すと「最後の確認」の前提が崩れるため直接挿入）。
    const confirmId = await insertConfirmationSubtaskDirect(rawDb, id);
    const confirm = { id: confirmId };
    // 招待コード配布のような常設ミッション：残り23回。
    await Actions.updateItem.handler(ctx, {
      id,
      is_permanent_mission: true,
      mission_remaining_count: 23,
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v3.9.21",
      target_subtask_id: confirm.id,
      publish: true,
    });
    const before = await itemRow(rawDb, id);
    expect(before.rank).not.toBeNull();

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v3.9.21",
      operation_id: "op-1067-permanent-mission",
    });
    expect(done.ok).toBe(true);
    expect(done.completed_subtask_ids).toContain(confirm.id);
    // 確認サブタスクは完了するが、残数が正のため案件は完了しない。
    expect(done.status).toBeNull();
    const row = await itemRow(rawDb, id);
    expect(row.status).toBeNull();
    expect(row.rank).toBe(before.rank);
    const [mission] = await rawDb
      .select({ remaining: schema.items.missionRemainingCount })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    expect(mission!.remaining).toBe(23);
    const req = await requestRow(rawDb, created.request_id);
    expect(req.state).toBe("resolved");
  });

  test("再送の版照合は記録時の版で行う：依頼の版が後から変わっても・依頼が削除されても（指摘3・中、済み）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(ctx, rawDb, "v3.9.21");

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-1067-replay-version-done",
    });
    expect(done.ok).toBe(true);

    // 依頼レコードの版が後から v3.9.22 へ変わっても、確定時の版での
    // 再送は再生され、変わった後の版での再送はエラーになる。
    await rawDb
      .update(schema.waitingRequests)
      .set({ targetVersion: "v3.9.22" })
      .where(eq(schema.waitingRequests.requestId, requestId));
    const replayOld = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-1067-replay-version-done",
    });
    expect(replayOld.already_recorded).toBe(true);
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: "v3.9.22",
        operation_id: "op-1067-replay-version-done",
      }),
    ).rejects.toThrow();

    // 依頼レコードが削除されても、確定時の版での再送は受領結果を返し、
    // 違う版での再送はエラーになる。
    await rawDb
      .delete(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, requestId));
    const replayDeleted = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-1067-replay-version-done",
    });
    expect(replayDeleted.already_recorded).toBe(true);
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: "v3.9.20",
        operation_id: "op-1067-replay-version-done",
      }),
    ).rejects.toThrow();
  });

  test("再送の版照合は記録時の版で行う：依頼の版が後から変わっても（指摘3・中、やり直し）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(ctx, rawDb, "v3.9.21");

    const redo = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "吹き出しがはみ出しています",
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-1067-replay-version-redo",
    });
    expect(redo.ok).toBe(true);

    await rawDb
      .update(schema.waitingRequests)
      .set({ targetVersion: "v3.9.22" })
      .where(eq(schema.waitingRequests.requestId, requestId));
    const replayOld = await Actions.requestWaitingRedo.handler(ctx, {
      item_id: id,
      comment: "吹き出しがはみ出しています",
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-1067-replay-version-redo",
    });
    expect(replayOld.already_recorded).toBe(true);
    await expect(
      Actions.requestWaitingRedo.handler(ctx, {
        item_id: id,
        comment: "吹き出しがはみ出しています",
        request_id: requestId,
        target_version: "v3.9.22",
        operation_id: "op-1067-replay-version-redo",
      }),
    ).rejects.toThrow();
  });

  test("別案件のサブタスク・存在しないサブタスクを対象にした依頼作成は失敗する", async () => {
    const { ctx } = await makeHarness();
    const { id: a } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "案件A",
      status: null,
    });
    const subA = await Actions.createSubtask.handler(ctx, {
      item_id: a,
      title: "案件Aの確認",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const { id: b } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "案件B",
      status: null,
    });

    await expect(
      Actions.createWaitingRequest.handler(ctx, {
        item_id: b,
        instruction: "別案件のサブタスクを対象にする",
        target_subtask_id: subA.id,
        publish: true,
      }),
    ).rejects.toThrow();
    await expect(
      Actions.createWaitingRequest.handler(ctx, {
        item_id: b,
        instruction: "存在しないサブタスクを対象にする",
        target_subtask_id: 999999,
        publish: true,
      }),
    ).rejects.toThrow();
    // 失敗した作成では依頼は残らない。
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: b,
    });
    expect(state.open_request_id).toBeNull();
  });

  test("同じ operation_id の再送で対象版が違うとエラーになる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(ctx, rawDb, "v3.9.21");

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-replay-version",
    });
    expect(done.ok).toBe(true);

    // 同じ operation_id でも、提示された対象版が記録時と違う再送は
    // 別のカードからの流用としてエラーになる。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: "v3.9.20",
        operation_id: "op-standalone-replay-version",
      }),
    ).rejects.toThrow();

    // 同じ版での再送は再生される。
    const replay = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-replay-version",
    });
    expect(replay.already_recorded).toBe(true);
  });

  test("解決済み依頼への別 operation_id での済みは失敗する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeStandaloneItem(ctx, rawDb, "v3.9.21");

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-standalone-first",
    });
    expect(done.ok).toBe(true);

    // 依頼は resolved 済み。別 operation_id での再応答は失敗し、
    // 操作記録は増えない。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: id,
        request_id: requestId,
        target_version: "v3.9.21",
        operation_id: "op-standalone-second",
      }),
    ).rejects.toThrow();
    expect(await operationRow(rawDb, "op-standalone-second")).toBeUndefined();
    const req = await requestRow(rawDb, requestId);
    expect(req.state).toBe("resolved");
  });

  test("getItemWaitingState は単独依頼の open_request_id／target_version を返す", async () => {
    const { ctx } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "照会の単独依頼テスト",
      status: null,
    });
    // 実作業を先に作る（item 139 subtask 1244：確認だけの状態で
    // 作ると対応待ちへ移ってしまい、依頼が無い状態を作れない）。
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

    // 依頼が無いときは両方 null。
    const none = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(none.open_request_id).toBeNull();
    expect(none.open_request_target_version).toBeNull();

    // 未掲載の依頼があっても null のまま。
    const unpublished = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "まだ納品されていません",
      target_label: "進捗ボード",
      target_version: "v3.9.21",
    });
    const hidden = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(hidden.open_request_id).toBeNull();
    expect(hidden.open_request_target_version).toBeNull();

    // 掲載すると依頼IDと対象版が返る。
    await Actions.publishWaitingRequest.handler(ctx, {
      item_id: id,
      request_id: unpublished.request_id,
    });
    const listed = await Actions.getItemWaitingState.handler(ctx, {
      item_id: id,
    });
    expect(listed.open_request_id).toBe(unpublished.request_id);
    expect(listed.open_request_target_version).toBe("v3.9.21");
  });

  test("済み＋自動移行：再送は初回に確定した「対応待ち」を返す", async () => {
    const { ctx, rawDb } = await makeHarness();
    // 確認サブタスク2件だけの案件（実作業なし）。アクション経由で
    // 作ると作った時点で対応待ちへ移ってしまうため、直接入れる。
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "済みで確認だけが残る案件",
      status: null,
    });
    const c1 = await insertConfirmationSubtaskDirect(rawDb, id, "実画面で確認する1");
    await insertConfirmationSubtaskDirect(rawDb, id, "実画面で確認する2");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実画面を確認してください",
      target_label: "進捗ボード",
      target_version: "v1",
      target_subtask_id: c1,
      publish: true,
    });
    const requestId = created.request_id;
    expect((await itemRow(rawDb, id)).status).toBeNull();

    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v1",
      operation_id: "op-1263-migration-1",
    });
    expect(done.ok).toBe(true);
    expect(done.already_recorded).toBe(false);
    expect(done.completed_subtask_ids).toContain(c1);
    // C1 が完了して残りが確認だけになり、バッチ内で対応待ちへ移る。
    expect(done.status).toBe("対応待ち");
    const after = await itemRow(rawDb, id);
    expect(after.status).toBe("対応待ち");
    expect(after.waitingRequestId).not.toBeNull();
    expect(after.waitingRequestId).not.toBe(requestId);
    // 確定時の status が応答記録に残る。
    const [op] = await rawDb
      .select({
        resultStatus: schema.waitingOperations.resultStatus,
        resultStatusRecorded: schema.waitingOperations.resultStatusRecorded,
      })
      .from(schema.waitingOperations)
      .where(eq(schema.waitingOperations.operationId, "op-1263-migration-1"));
    expect(op!.resultStatus).toBe("対応待ち");
    expect(op!.resultStatusRecorded).toBe(1);

    // 同じ operation_id の再送は、初回と同じ status を返す。
    const replayed = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v1",
      operation_id: "op-1263-migration-1",
    });
    expect(replayed.ok).toBe(true);
    expect(replayed.already_recorded).toBe(true);
    expect(replayed.completed_subtask_ids).toContain(c1);
    expect(replayed.status).toBe("対応待ち");
  });

  test("済み（キューへ戻る）：再送は初回に確定した null を返す", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, confirm, requestId } = await makeStandaloneItem(
      ctx,
      rawDb,
      "v3.9.21",
    );
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-1263-migration-2",
    });
    expect(done.ok).toBe(true);
    expect(done.already_recorded).toBe(false);
    // 実作業が残るため親はキューへ戻り、status は null。
    expect(done.status).toBeNull();
    const [op] = await rawDb
      .select({
        resultStatus: schema.waitingOperations.resultStatus,
        resultStatusRecorded: schema.waitingOperations.resultStatusRecorded,
      })
      .from(schema.waitingOperations)
      .where(eq(schema.waitingOperations.operationId, "op-1263-migration-2"));
    expect(op!.resultStatus).toBeNull();
    expect(op!.resultStatusRecorded).toBe(1);

    const replayed = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: "v3.9.21",
      operation_id: "op-1263-migration-2",
    });
    expect(replayed.ok).toBe(true);
    expect(replayed.already_recorded).toBe(true);
    expect(replayed.completed_subtask_ids).toContain(confirm.id);
    expect(replayed.status).toBeNull();
  });
});
