// 反映完了からの再確認登録（item 139 subtask 1047、2026-11-22、
// Codexの設計 codex_stage23_waitingrecheck_consult_20261122.md
// 相談B の後段）。
//
// やり直し起点の修正は、着手時点で createWaitingRecheckPlan が
// 「反映後に再確認を出す」予定（waiting_recheck_plans）を永続化し、
// 反映完了の時点で registerWaitingRecheck が新しい確認依頼を発行
// して予定を閉じる。このファイルはその受け入れ条件を固定する：
// - 予定の作成は元依頼・元操作（この案件の、その依頼への redo）を
//   検証し、不一致では何も作らない。同じ操作の再作成は冪等
// - 登録すると掲載済み（published）の新依頼が発行され、対象版・
//   確認先・変更点・確認項目・対象サブタスクと、元のやり直し操作
//   への参照（source_operation_id）を持つ。予定は registered に
//   なり、登録先の依頼IDを記録する
// - 再登録は記録の再生で、新しい依頼は作らない
// - 旧版の open 依頼が残っていれば、新依頼の発行と同時に
//   差し替え済み（closed）になり、旧IDでは応答できなくなる
// - 同じ版の open 依頼がある場合は依頼を作り直さず、その依頼を
//   更新して使う（文面だけの修正で依頼IDが churn しない）
// - 未登録の予定は listWaitingRecheckPlans(state='planned') に
//   残り続ける（登録失敗・未実施でも「登録待ち」として再試行
//   できる状態が正）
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
    invocationId: "waiting-recheck-test",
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

async function requestRow(db: Db, requestId: string) {
  const [row] = await db
    .select({
      state: schema.waitingRequests.state,
      publishedAt: schema.waitingRequests.publishedAt,
      targetVersion: schema.waitingRequests.targetVersion,
      targetLabel: schema.waitingRequests.targetLabel,
      instruction: schema.waitingRequests.instruction,
      targetSubtaskId: schema.waitingRequests.targetSubtaskId,
      sourceOperationId: schema.waitingRequests.sourceOperationId,
    })
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.requestId, requestId));
  return row!;
}

async function requestsOfItem(db: Db, itemId: number) {
  return db
    .select({
      requestId: schema.waitingRequests.requestId,
      state: schema.waitingRequests.state,
    })
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.itemId, itemId));
}

// やり直し応答まで進んだ案件を用意する：確認依頼 v1（掲載済み）
// に対して本人が「やり直し」を返し、依頼は resolved、操作記録
// （kind='redo'）が残っている状態。修正着手の起点はここ。
async function makeRedoScenario(ctx: Ctx, operationId = "op-redo-1") {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title: "再確認登録のテスト",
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
    instruction: "v1 を確認してください",
    target_label: "進捗ボード",
    target_version: "v1",
    target_subtask_id: confirm.id,
    publish: true,
  });
  const redo = await Actions.requestWaitingRedo.handler(ctx, {
    item_id: id,
    comment: "吹き出しがはみ出しています",
    request_id: created.request_id,
    target_version: "v1",
    operation_id: operationId,
  });
  expect(redo.ok).toBe(true);
  return { itemId: id, confirmId: confirm.id, requestId: created.request_id, operationId };
}

describe("再確認の予定（createWaitingRecheckPlan）", () => {
  test("予定が作られ、list で planned として見える", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);

    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
      target_subtask_id: s.confirmId,
    });
    expect(plan.ok).toBe(true);
    expect(plan.already_planned).toBe(false);
    expect(plan.state).toBe("planned");

    const listed = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: s.itemId,
    });
    expect(listed.plans).toHaveLength(1);
    const p = listed.plans[0]!;
    expect(p.plan_id).toBe(plan.plan_id);
    expect(p.state).toBe("planned");
    expect(p.source_request_id).toBe(s.requestId);
    expect(p.source_operation_id).toBe(s.operationId);
    expect(p.target_subtask_id).toBe(s.confirmId);
    expect(p.registered_request_id).toBeNull();
    expect(p.registered_target_version).toBeNull();
    void rawDb;
  });

  test("同じ操作の再作成は冪等で、予定は1件のまま", async () => {
    const { ctx } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const first = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    const second = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    expect(second.already_planned).toBe(true);
    expect(second.plan_id).toBe(first.plan_id);
    const listed = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: s.itemId,
    });
    expect(listed.plans).toHaveLength(1);
  });

  test("検証に失敗する予定は作られない", async () => {
    const { ctx } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    // 別の案件と、その案件の依頼・サブタスク。
    const other = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "別の案件",
      status: null,
    });
    const otherSub = await Actions.createSubtask.handler(ctx, {
      item_id: other.id,
      title: "別の案件のサブタスク",
    });
    const otherReq = await Actions.createWaitingRequest.handler(ctx, {
      item_id: other.id,
      instruction: "別の案件の依頼",
      target_version: "v9",
      publish: true,
    });

    // 存在しない案件。
    await expect(
      Actions.createWaitingRecheckPlan.handler(ctx, {
        item_id: 999999,
        source_request_id: s.requestId,
        source_operation_id: s.operationId,
      }),
    ).rejects.toThrow();
    // 元依頼が別案件のもの。
    await expect(
      Actions.createWaitingRecheckPlan.handler(ctx, {
        item_id: s.itemId,
        source_request_id: otherReq.request_id,
        source_operation_id: s.operationId,
      }),
    ).rejects.toThrow();
    // 元操作が存在しない。
    await expect(
      Actions.createWaitingRecheckPlan.handler(ctx, {
        item_id: s.itemId,
        source_request_id: s.requestId,
        source_operation_id: "op-does-not-exist",
      }),
    ).rejects.toThrow();
    // 元操作が別依頼への応答（この案件の redo だが依頼が違う）。
    await expect(
      Actions.createWaitingRecheckPlan.handler(ctx, {
        item_id: s.itemId,
        source_request_id: otherReq.request_id,
        source_operation_id: s.operationId,
      }),
    ).rejects.toThrow();
    // 対象サブタスクが別案件のもの。
    await expect(
      Actions.createWaitingRecheckPlan.handler(ctx, {
        item_id: s.itemId,
        source_request_id: s.requestId,
        source_operation_id: s.operationId,
        target_subtask_id: otherSub.id,
      }),
    ).rejects.toThrow();

    const listed = await Actions.listWaitingRecheckPlans.handler(ctx, {});
    expect(listed.plans).toHaveLength(0);
  });

  test("「済み」操作は予定の起点にならない", async () => {
    const { ctx } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "済み操作のテスト",
      status: null,
    });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認してください",
      target_version: "v1",
      publish: true,
    });
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
      target_version: "v1",
      operation_id: "op-done-1",
    });
    await expect(
      Actions.createWaitingRecheckPlan.handler(ctx, {
        item_id: id,
        source_request_id: created.request_id,
        source_operation_id: "op-done-1",
      }),
    ).rejects.toThrow();
    const listed = await Actions.listWaitingRecheckPlans.handler(ctx, {});
    expect(listed.plans).toHaveLength(0);
  });
});

describe("再確認の登録（registerWaitingRecheck）", () => {
  test("登録で掲載済みの新依頼が発行され、予定は registered になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
      target_subtask_id: s.confirmId,
    });

    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
      target_label: "進捗ボード",
      instruction: "吹き出しのはみ出しを直しました。再度確認してください",
    });
    expect(registered.ok).toBe(true);
    expect(registered.already_registered).toBe(false);
    expect(registered.updated_existing).toBe(false);
    expect(registered.superseded_request_id).toBeNull();
    expect(registered.request_id).not.toBe(s.requestId);

    const req = await requestRow(rawDb, registered.request_id);
    expect(req.state).toBe("open");
    // 発行時点で掲載済み（対応待ちに出る）。
    expect(req.publishedAt).not.toBeNull();
    expect(req.targetVersion).toBe("v2");
    expect(req.targetLabel).toBe("進捗ボード");
    expect(req.instruction).toContain("再度確認してください");
    // 元のやり直し操作への参照と、予定の対象サブタスクの引き継ぎ。
    expect(req.sourceOperationId).toBe(s.operationId);
    expect(req.targetSubtaskId).toBe(s.confirmId);

    // 対応待ちの照会でも新しい依頼が open として見える。
    const state = await Actions.getItemWaitingState.handler(ctx, {
      item_id: s.itemId,
    });
    expect(state.open_request_id).toBe(registered.request_id);
    expect(state.open_request_target_version).toBe("v2");

    // 予定は registered になり、登録先を記録する。planned には残らない。
    const planned = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: s.itemId,
      state: "planned",
    });
    expect(planned.plans).toHaveLength(0);
    const done = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: s.itemId,
      state: "registered",
    });
    expect(done.plans).toHaveLength(1);
    expect(done.plans[0]!.registered_request_id).toBe(registered.request_id);
    expect(done.plans[0]!.registered_target_version).toBe("v2");
  });

  test("再登録は記録の再生で、依頼は増えない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    const first = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
    });
    const before = await requestsOfItem(rawDb, s.itemId);
    const replay = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
    });
    expect(replay.already_registered).toBe(true);
    expect(replay.request_id).toBe(first.request_id);
    const after = await requestsOfItem(rawDb, s.itemId);
    expect(after).toHaveLength(before.length);
  });

  test("登録時の対象サブタスク指定が予定の引き継ぎより優先される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const second = await Actions.createSubtask.handler(ctx, {
      item_id: s.itemId,
      title: "新しい確認サブタスク",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
      target_subtask_id: s.confirmId,
    });
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
      target_subtask_id: second.id,
    });
    const req = await requestRow(rawDb, registered.request_id);
    expect(req.targetSubtaskId).toBe(second.id);
  });

  test("旧版の open 依頼は差し替え済みとして閉じられ、旧IDでは応答できない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    // 修正の反映前に、別版の依頼が open で残っている状態。
    const stale = await Actions.createWaitingRequest.handler(ctx, {
      item_id: s.itemId,
      instruction: "古い版の依頼",
      target_version: "v1.5",
      publish: true,
    });

    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
      instruction: "v2 を確認してください",
    });
    expect(registered.superseded_request_id).toBe(stale.request_id);
    expect(registered.updated_existing).toBe(false);

    const staleRow = await requestRow(rawDb, stale.request_id);
    expect(staleRow.state).toBe("closed");
    const newRow = await requestRow(rawDb, registered.request_id);
    expect(newRow.state).toBe("open");
    expect(newRow.publishedAt).not.toBeNull();

    // open な依頼は常に1件だけ。
    const all = await requestsOfItem(rawDb, s.itemId);
    expect(all.filter((r) => r.state === "open")).toHaveLength(1);

    // 差し替えられた旧依頼IDへの「済み」は成立しない（旧版の済みが
    // 新版の確認を閉じることはない）。
    await expect(
      Actions.markWaitingDone.handler(ctx, {
        item_id: s.itemId,
        request_id: stale.request_id,
        target_version: "v1.5",
        operation_id: "op-done-stale",
      }),
    ).rejects.toThrow();
    const stillOpen = await requestRow(rawDb, registered.request_id);
    expect(stillOpen.state).toBe("open");
  });

  test("同じ版の open 依頼は作り直さず更新して使う", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    // 同じ版 v2 の依頼が既に open（未掲載）で存在する。
    const existing = await Actions.createWaitingRequest.handler(ctx, {
      item_id: s.itemId,
      instruction: "古い文面",
      target_version: "v2",
      publish: false,
    });
    const before = await requestsOfItem(rawDb, s.itemId);

    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
      instruction: "新しい文面で確認してください",
    });
    expect(registered.updated_existing).toBe(true);
    expect(registered.already_registered).toBe(false);
    expect(registered.request_id).toBe(existing.request_id);
    expect(registered.superseded_request_id).toBeNull();

    const after = await requestsOfItem(rawDb, s.itemId);
    expect(after).toHaveLength(before.length);
    const req = await requestRow(rawDb, existing.request_id);
    expect(req.state).toBe("open");
    expect(req.instruction).toBe("新しい文面で確認してください");
    // 納品が確定したので未掲載だった依頼も掲載される。
    expect(req.publishedAt).not.toBeNull();
    // 元のやり直し操作への参照が付く。
    expect(req.sourceOperationId).toBe(s.operationId);

    const done = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: s.itemId,
      state: "registered",
    });
    expect(done.plans).toHaveLength(1);
    expect(done.plans[0]!.registered_request_id).toBe(existing.request_id);
  });

  test("存在しない予定・別案件の予定では登録できない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    await expect(
      Actions.registerWaitingRecheck.handler(ctx, {
        item_id: s.itemId,
        plan_id: 999999,
        target_version: "v2",
      }),
    ).rejects.toThrow();
    const other = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "別の案件",
      status: null,
    });
    await expect(
      Actions.registerWaitingRecheck.handler(ctx, {
        item_id: other.id,
        plan_id: plan.plan_id,
        target_version: "v2",
      }),
    ).rejects.toThrow();
    // 失敗した登録では依頼は増えず、予定は planned のまま残る
    // （登録待ちとして再試行できる）。
    const all = await requestsOfItem(rawDb, s.itemId);
    expect(all.filter((r) => r.state === "open")).toHaveLength(0);
    const planned = await Actions.listWaitingRecheckPlans.handler(ctx, {
      item_id: s.itemId,
      state: "planned",
    });
    expect(planned.plans).toHaveLength(1);
  });

  test("中1: 登録済みの予定へ異なる対象版で再登録すると明示的に失敗する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    const first = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
    });
    const before = await requestsOfItem(rawDb, s.itemId);

    // v2 で登録済みの予定に v3 を指定しても、旧版の依頼IDを
    // 成功として返さない（呼び出し元が v3 の再確認を掲載できた
    // と誤認しない）。
    await expect(
      Actions.registerWaitingRecheck.handler(ctx, {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v3",
      }),
    ).rejects.toThrow();
    const after = await requestsOfItem(rawDb, s.itemId);
    expect(after).toHaveLength(before.length);
    const open = after.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.requestId).toBe(first.request_id);

    // 同じ版での再送は従来どおり記録の再生になる。
    const replay = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
    });
    expect(replay.already_registered).toBe(true);
    expect(replay.request_id).toBe(first.request_id);
  });

  test("中2: 同版更新で対象を省略すると、予定の対象が既存依頼の対象より優先される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const second = await Actions.createSubtask.handler(ctx, {
      item_id: s.itemId,
      title: "予定側の確認サブタスク",
      people: "オーナー",
      waiting_role: "confirmation",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
      target_subtask_id: second.id,
    });
    const existing = await Actions.createWaitingRequest.handler(ctx, {
      item_id: s.itemId,
      instruction: "古い文面",
      target_version: "v2",
      target_subtask_id: s.confirmId,
      publish: false,
    });
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
      instruction: "新しい文面",
    });
    expect(registered.updated_existing).toBe(true);
    const req = await requestRow(rawDb, existing.request_id);
    expect(req.targetSubtaskId).toBe(second.id);
  });

  test("中2: 同版更新で予定にも対象が無ければ、既存依頼の対象サブタスクが保持される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    const existing = await Actions.createWaitingRequest.handler(ctx, {
      item_id: s.itemId,
      instruction: "古い文面",
      target_version: "v2",
      target_subtask_id: s.confirmId,
      publish: false,
    });
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
      instruction: "新しい文面",
    });
    expect(registered.updated_existing).toBe(true);
    const req = await requestRow(rawDb, existing.request_id);
    // 指定を省略しただけでひもづけが null に落ちない（その後の
    // 「済」が対象サブタスクも完了できる）。
    expect(req.targetSubtaskId).toBe(s.confirmId);
  });

  test("中2: 同版更新で対象サブタスクに null を明示すると、ひもづけが解除される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
      target_subtask_id: s.confirmId,
    });
    const existing = await Actions.createWaitingRequest.handler(ctx, {
      item_id: s.itemId,
      instruction: "古い文面",
      target_version: "v2",
      target_subtask_id: s.confirmId,
      publish: false,
    });
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_version: "v2",
      target_subtask_id: null,
    });
    expect(registered.updated_existing).toBe(true);
    const req = await requestRow(rawDb, existing.request_id);
    // 明示的な null は「解除」の指定として効く（省略による保持
    // と区別される）。
    expect(req.targetSubtaskId).toBeNull();
  });
});
