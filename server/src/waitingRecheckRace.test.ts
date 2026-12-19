// 反映完了からの再確認登録（item 139 subtask 1047）の競合ケースの
// 回帰テスト（2026-11-23、Codexの完成品レビュー高への対応、
// subtask 1121）。
//
// Codexの指摘は「2本の呼び出しがともに予定を planned と読み、open
// 依頼がない状態まで読んだ後、先行登録→本人の『済』→後発の書き
// 込み、の順になると、後発が回答済みの確認を再発行できる」という
// もの。ここでは queueMembershipRace と同じ手法で再現する：
// ctx.db() が返す drizzle DB を Proxy で包み、後発の呼び出しが
// 確定バッチ（db.batch）を実行する直前に、生の DB 側で「先行登録
// の確定→（必要なら）本人の『済』」を割り込ませる。後発の事前
// 読み取りは planned／open なし（または旧版 open）の古い状態で
// 完了しているため、書き込み時点の照合が無ければ後発の書き込み
// がそのまま通る。
//
// 確認する不変条件：
// - 新規発行：先行登録→済の後に来た後発の書き込みは全て0行に
//   なり、新しい open 依頼は作られない。予定は先行の依頼を指
//   したまま（登録先が後発の依頼へ差し替わらない）。後発の呼
//   び出し自体は、先行の依頼IDを already_registered: true で
//   受け取る（再レビュー中への対応、subtask 1125：登録済みの
//   結果を失敗として返さない）。
// - 同版更新：後発の同版更新は、先行登録が確定した依頼の文面
//   を上書きしない。後発は同版更新の対象だった依頼のIDを
//   already_registered: true で受け取る。
// - 差し替え：後発の差し替え書き込みも同様に止まり、先行登録
//   の依頼への『済』が保たれる。後発は先行の依頼IDを受け取る。
// - 版不一致：先行登録が後発と異なる対象版で確定していた場
//   合は、後発は版不一致として失敗する（旧版の登録を新版の
//   登録成立と誤認させない）。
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

  // 干渉の差し込み先（1回きり）：後発の呼び出しが db.batch を
  // 実行する直前。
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
    invocationId: "waiting-recheck-race-test",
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
  };
}

async function requestRow(db: Db, requestId: string) {
  const [row] = await db
    .select({
      state: schema.waitingRequests.state,
      instruction: schema.waitingRequests.instruction,
      targetVersion: schema.waitingRequests.targetVersion,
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

// waitingRecheck.test.ts の makeRedoScenario と同じ前提：確認依頼
// v1（掲載済み）に「やり直し」が返り、操作記録が残っている状態。
async function makeRedoScenario(ctx: Ctx, operationId = "op-redo-race-1") {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title: "再確認登録の競合テスト",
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

describe("再確認登録の競合（subtask 1121、レビュー高）", () => {
  test("新規発行: 先行登録→済の後の後発書き込みは全て止まり、後発は先行の依頼IDを already_registered で受け取る", async () => {
    const h = await makeHarness();
    const s = await makeRedoScenario(h.ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(h.ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });

    // 後発は「予定 planned・open なし」まで読み終えている。確定
    // バッチの直前に、先行登録の確定とその依頼への「済」を割り
    // 込ませる（Codexの再現順序そのまま）。
    let firstRequestId = "";
    h.interfereBeforeBatchOnce(async () => {
      const first = await Actions.registerWaitingRecheck.handler(h.ctx, {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v2",
        instruction: "先行登録の文面",
      });
      firstRequestId = first.request_id;
      await Actions.markWaitingDone.handler(h.ctx, {
        item_id: s.itemId,
        request_id: first.request_id,
        target_version: "v2",
        operation_id: "op-done-race-first",
      });
    });

    // 後発の書き込みは全て0行になり新しい依頼は作られないが、
    // 登録自体は先行で済んでいるため、後発は競合エラーではな
    // く先行の依頼IDを already_registered: true で受け取る
    // （subtask 1125）。
    const late = await Actions.registerWaitingRecheck.handler(
      h.wrappedCtx,
      {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v2",
        instruction: "後発登録の文面",
      },
    );
    expect(late.already_registered).toBe(true);
    expect(late.request_id).toBe(firstRequestId);
    expect(late.updated_existing).toBe(false);
    expect(late.superseded_request_id).toBeNull();

    // 済ませた確認は再び表示されない：open な依頼は無く、依頼の
    // 総数も先行登録の時点から増えていない。
    const all = await requestsOfItem(h.rawDb, s.itemId);
    expect(all.filter((r) => r.state === "open")).toHaveLength(0);
    expect(all).toHaveLength(2); // v1（redoで解決済み）＋先行の v2
    const firstRow = await requestRow(h.rawDb, firstRequestId);
    expect(firstRow.state).toBe("resolved");
    expect(firstRow.instruction).toBe("先行登録の文面");
    // 予定の登録先は先行の依頼のまま（後発の依頼へ差し替わら
    // ない）。
    const registered = await Actions.listWaitingRecheckPlans.handler(
      h.ctx,
      { item_id: s.itemId, state: "registered" },
    );
    expect(registered.plans).toHaveLength(1);
    expect(registered.plans[0]!.registered_request_id).toBe(
      firstRequestId,
    );
    expect(registered.plans[0]!.registered_target_version).toBe("v2");
  });

  test("同版更新: 後発の同版更新は先行登録の文面を上書きせず、後発は対象の依頼IDを already_registered で受け取る", async () => {
    const h = await makeHarness();
    const s = await makeRedoScenario(h.ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(h.ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    // 同じ版 v2 の依頼が既に open（未掲載）で存在する。後発は
    // この依頼の同版更新まで読み終えている。
    const existing = await Actions.createWaitingRequest.handler(h.ctx, {
      item_id: s.itemId,
      instruction: "元の文面",
      target_version: "v2",
      publish: false,
    });

    h.interfereBeforeBatchOnce(async () => {
      await Actions.registerWaitingRecheck.handler(h.ctx, {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v2",
        instruction: "先行登録の文面",
      });
    });

    // 後発の書き込みは確定しないが、登録は先行で済んでいるた
    // め、後発は同版更新の対象だった依頼のIDを
    // already_registered: true で受け取る（subtask 1125）。
    const late = await Actions.registerWaitingRecheck.handler(
      h.wrappedCtx,
      {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v2",
        instruction: "後発登録の文面",
      },
    );
    expect(late.already_registered).toBe(true);
    expect(late.request_id).toBe(existing.request_id);
    expect(late.updated_existing).toBe(false);

    // 後発の書き込みは確定していない：依頼は先行登録の文面の
    // まま open で残る。
    const req = await requestRow(h.rawDb, existing.request_id);
    expect(req.state).toBe("open");
    expect(req.instruction).toBe("先行登録の文面");
  });

  test("差し替え: 後発の差し替え書き込みも止まり、先行登録への済が保たれ、後発は先行の依頼IDを受け取る", async () => {
    const h = await makeHarness();
    const s = await makeRedoScenario(h.ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(h.ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });
    // 別版の依頼が open で残っている。後発はこの依頼を差し替え
    // る経路まで読み終えている。
    await Actions.createWaitingRequest.handler(h.ctx, {
      item_id: s.itemId,
      instruction: "古い版の依頼",
      target_version: "v1.5",
      publish: true,
    });

    let firstRequestId = "";
    h.interfereBeforeBatchOnce(async () => {
      const first = await Actions.registerWaitingRecheck.handler(h.ctx, {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v2",
        instruction: "先行登録の文面",
      });
      firstRequestId = first.request_id;
      await Actions.markWaitingDone.handler(h.ctx, {
        item_id: s.itemId,
        request_id: first.request_id,
        target_version: "v2",
        operation_id: "op-done-race-supersede",
      });
    });

    // 後発の差し替え書き込みは全て0行になるが、登録は先行で
    // 済んでいるため、後発は先行の依頼IDを
    // already_registered: true で受け取る（subtask 1125）。
    const late = await Actions.registerWaitingRecheck.handler(
      h.wrappedCtx,
      {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v2",
        instruction: "後発登録の文面",
      },
    );
    expect(late.already_registered).toBe(true);
    expect(late.request_id).toBe(firstRequestId);
    expect(late.superseded_request_id).toBeNull();

    const all = await requestsOfItem(h.rawDb, s.itemId);
    expect(all.filter((r) => r.state === "open")).toHaveLength(0);
    const firstRow = await requestRow(h.rawDb, firstRequestId);
    expect(firstRow.state).toBe("resolved");
    expect(firstRow.instruction).toBe("先行登録の文面");
    const registered = await Actions.listWaitingRecheckPlans.handler(
      h.ctx,
      { item_id: s.itemId, state: "registered" },
    );
    expect(registered.plans).toHaveLength(1);
    expect(registered.plans[0]!.registered_request_id).toBe(
      firstRequestId,
    );
  });

  test("版不一致: 先行登録が異なる対象版で確定していた場合、後発は版不一致として失敗する", async () => {
    const h = await makeHarness();
    const s = await makeRedoScenario(h.ctx);
    const plan = await Actions.createWaitingRecheckPlan.handler(h.ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
    });

    // 後発は「予定 planned・open なし」まで読み終えている。確定
    // バッチの直前に、先行登録が後発と異なる対象版 v3 で確定
    // する。後発の書き込みは0行になり、再読込では登録済みだ
    // が版が違うため、版不一致として失敗する（旧版の登録を
    // 新版の登録成立と誤認させない。subtask 1125）。
    let firstRequestId = "";
    h.interfereBeforeBatchOnce(async () => {
      const first = await Actions.registerWaitingRecheck.handler(h.ctx, {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v3",
        instruction: "先行登録の文面",
      });
      firstRequestId = first.request_id;
    });

    await expect(
      Actions.registerWaitingRecheck.handler(h.wrappedCtx, {
        item_id: s.itemId,
        plan_id: plan.plan_id,
        target_version: "v2",
        instruction: "後発登録の文面",
      }),
    ).rejects.toThrow("異なる対象版「v2」の登録としては成立しません");

    // 後発は何も作っていない：open な依頼は先行の v3 だけ。
    const all = await requestsOfItem(h.rawDb, s.itemId);
    expect(all).toHaveLength(2); // v1（redoで解決済み）＋先行の v3
    const openRows = all.filter((r) => r.state === "open");
    expect(openRows).toHaveLength(1);
    expect(openRows[0]!.requestId).toBe(firstRequestId);
    const registered = await Actions.listWaitingRecheckPlans.handler(
      h.ctx,
      { item_id: s.itemId, state: "registered" },
    );
    expect(registered.plans).toHaveLength(1);
    expect(registered.plans[0]!.registered_target_version).toBe("v3");
  });
});
