// sub 2453 調査用テスト（スクラッチ専用・本番未投入）:
// item 301 の実状態（standalone 依頼 7cd10074…、対象確認 2325、
// target_version 20261205-band-ship-2321、長文 instruction）を
// インメモリ DB で再現し、クライアントが組み立てる送信引数の
// バリエーションごとに markWaitingDone が成功するか／どの
// エラー文で失敗するかを実測する。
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

const INSTRUCTION =
  "進捗ボード（BUILD_ID 20261205-band-ship-2321）の要約帯を実機で確認してください。\n1. Museアプリで進捗ボードを開く\n2. 一番上の要約帯を見る：数字の下に色バーが出ていないこと\n3. マスとマスの間に薄い縦線が無いこと（余白だけで分かれていること）\n4. 数字が前より大きくなっていること\n5. 画面幅を320px相当まで狭くできる場合は、2桁の数字がマスからはみ出していないことも見る（P3-Bの候補）\n6. 問題なければ「済」、おかしいところがあれば「やり直し」で内容を書く";
const TARGET_TITLE =
  "実機確認：要約帯の色バーなし・縦線なし・数字拡大（BUILD_ID 20261205-band-ship-2321）";
const VERSION = "20261205-band-ship-2321";

async function makeHarness() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "waiting-stuck-301-test",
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

async function seed301(ctx: Ctx, rawDb: Db) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title: "進捗ボード改修：要約帯の数字下のバーを無くし、空いた分で数字を大きくする",
    status: null,
  });
  await rawDb.update(schema.items).set({ rank: 1 }).where(eq(schema.items.id, id));
  // 完了済みの通常サブタスク2件（item 301 の実構成に寄せる）
  for (const t of ["相談する", "実装する"]) {
    await rawDb.insert(schema.subtasks).values({
      itemId: id, title: t, people: "みゅーちゃん", done: 1,
      writeToken: crypto.randomUUID(),
    });
  }
  const [target] = await rawDb.insert(schema.subtasks).values({
    itemId: id, title: TARGET_TITLE, people: "ひろむ",
    waitingRole: "confirmation", done: 0,
    writeToken: crypto.randomUUID(),
  }).returning({ id: schema.subtasks.id });
  const created = await Actions.createWaitingRequest.handler(ctx, {
    item_id: id,
    instruction: INSTRUCTION,
    target_label: "jin-bu-bodo",
    target_version: VERSION,
    prerequisites: "進捗ボードが BUILD_ID 20261205-band-ship-2321 で開けること",
    done_criteria: "要約帯に色バー・縦線が無く、数字が大きく表示されること",
    target_subtask_id: target!.id,
    publish: true,
  });
  // 本番の実状態に合わせる: 案件は対応待ちで、この依頼を参照している
  await rawDb.update(schema.items)
    .set({ status: "対応待ち", waitingRequestId: created.request_id, rank: null })
    .where(eq(schema.items.id, id));
  return { id, targetId: target!.id, requestId: created.request_id };
}

async function tryDone(ctx: Ctx, seed: Awaited<ReturnType<typeof seed301>>, extra: Record<string, unknown>) {
  try {
    const res = await Actions.markWaitingDone.handler(ctx, {
      item_id: seed.id,
      request_id: seed.requestId,
      target_version: VERSION,
      operation_id: "op-stuck301-test",
      comment: null,
      ...extra,
    } as never);
    return { ok: true as const, res };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
  }
}

async function seed301Legit(ctx: Ctx, rawDb: Db) {
  // 正規経路だけ: キューの案件へ standalone 依頼を掲載 →
  // 確認だけ残り案件の掃除で対応待ちへ移行（依頼は保持される）
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title: "進捗ボード改修：要約帯の数字下のバーを無くし、空いた分で数字を大きくする",
    status: null,
  });
  await rawDb.update(schema.items).set({ rank: 1 }).where(eq(schema.items.id, id));
  for (const t of ["相談する", "実装する"]) {
    await rawDb.insert(schema.subtasks).values({
      itemId: id, title: t, people: "みゅーちゃん", done: 1,
      writeToken: crypto.randomUUID(),
    });
  }
  const [target] = await rawDb.insert(schema.subtasks).values({
    itemId: id, title: TARGET_TITLE, people: "ひろむ",
    waitingRole: "confirmation", done: 0,
    writeToken: crypto.randomUUID(),
  }).returning({ id: schema.subtasks.id });
  const created = await Actions.createWaitingRequest.handler(ctx, {
    item_id: id,
    instruction: INSTRUCTION,
    target_label: "jin-bu-bodo",
    target_version: VERSION,
    prerequisites: "進捗ボードが BUILD_ID 20261205-band-ship-2321 で開けること",
    done_criteria: "要約帯に色バー・縦線が無く、数字が大きく表示されること",
    target_subtask_id: target!.id,
    publish: true,
  });
  await Actions.reconcileConfirmationOnlyQueueItems.handler(ctx, {});
  const [item] = await rawDb.select().from(schema.items).where(eq(schema.items.id, id));
  const holds = await rawDb.select().from(schema.waitingQueueHolds).where(eq(schema.waitingQueueHolds.itemId, id));
  console.log("LEGIT ITEM", JSON.stringify({ status: item?.status, waitingRequestId: item?.waitingRequestId, rank: item?.rank, holds: holds.length, holdReq: holds[0]?.requestId }));
  return { id, targetId: target!.id, requestId: created.request_id };
}

describe("item301 再現 (sub2453)", () => {
  test("V1-legit 正規経路で作った状態でも再現するか", async () => {
    const { ctx, rawDb } = await makeHarness();
    const seed = await seed301Legit(ctx, rawDb);
    const r = await tryDone(ctx, seed, {
      presented_instruction: INSTRUCTION,
      presented_answer_mode: "standalone",
      presented_target_subtask_id: seed.targetId,
      presented_confirmation_ids: [seed.targetId],
      presented_target_title: TARGET_TITLE,
    });
    console.log("V1-legit", JSON.stringify(r));
    expect(r.ok).toBe(true);
    const [item] = await rawDb.select().from(schema.items).where(eq(schema.items.id, seed.id));
    expect(item?.status).toBe("完了");
    expect(item?.waitingRequestId).toBeNull();
    const [target] = await rawDb.select().from(schema.subtasks).where(eq(schema.subtasks.id, seed.targetId));
    expect(target?.done).toBe(1);
    const ops = await rawDb.select().from(schema.waitingOperations);
    expect(ops).toHaveLength(1);
    const deliveries = await rawDb.select().from(schema.waitingDoneDeliveries);
    expect(deliveries).toHaveLength(1);
  });

  test("V6 回帰: 対応待ち＋standalone で別の確認が残る場合は対応待ちに留まる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const seed = await seed301Legit(ctx, rawDb);
    const [extra] = await rawDb.insert(schema.subtasks).values({
      itemId: seed.id, title: "もう1件の確認", people: "ひろむ",
      waitingRole: "confirmation", done: 0,
      writeToken: crypto.randomUUID(),
    }).returning({ id: schema.subtasks.id });
    const r = await tryDone(ctx, seed, {
      presented_instruction: INSTRUCTION,
      presented_answer_mode: "standalone",
      presented_target_subtask_id: seed.targetId,
      presented_confirmation_ids: [seed.targetId],
      presented_target_title: TARGET_TITLE,
    });
    console.log("V6", JSON.stringify(r), "extra", extra?.id);
    expect(r.ok).toBe(true);
    const [item] = await rawDb.select().from(schema.items).where(eq(schema.items.id, seed.id));
    expect(item?.status).toBe("対応待ち");
    expect(item?.waitingRequestId).not.toBeNull();
    expect(item?.waitingRequestId).not.toBe(seed.requestId);
  });

  test("V7 回帰: キュー内（status null）standalone で最後の確認を完了すると親も完了", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト", title: "キュー内 standalone", status: null,
    });
    const [target] = await rawDb.insert(schema.subtasks).values({
      itemId: id, title: TARGET_TITLE, people: "ひろむ",
      waitingRole: "confirmation", done: 0,
      writeToken: crypto.randomUUID(),
    }).returning({ id: schema.subtasks.id });
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id, instruction: INSTRUCTION, target_label: "jin-bu-bodo",
      target_version: VERSION, target_subtask_id: target!.id, publish: true,
    });
    const r = await tryDone(ctx, { id, targetId: target!.id, requestId: created.request_id }, {
      presented_instruction: INSTRUCTION,
      presented_answer_mode: "standalone",
      presented_target_subtask_id: target!.id,
      presented_target_title: TARGET_TITLE,
    });
    console.log("V7", JSON.stringify(r));
    expect(r.ok).toBe(true);
    const [item] = await rawDb.select().from(schema.items).where(eq(schema.items.id, id));
    expect(item?.status).toBe("完了");
  });

  test("V1 フル presented（現行クライアントの組み立て）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const seed = await seed301(ctx, rawDb);
    const state = await Actions.getItemWaitingState.handler(ctx, { item_id: seed.id });
    console.log("STATE", JSON.stringify({
      mode: state.open_request_answer_mode, target: state.open_request_target_subtask_id,
      ids: state.open_request_confirmation_ids, titles: state.open_request_confirmation_titles,
      targetTitle: state.open_request_target_title, version: state.open_request_target_version,
    }));
    const r = await tryDone(ctx, seed, {
      presented_instruction: INSTRUCTION,
      presented_answer_mode: "standalone",
      presented_target_subtask_id: seed.targetId,
      presented_confirmation_ids: [seed.targetId],
      presented_target_title: TARGET_TITLE,
    });
    console.log("V1", JSON.stringify(r));
    expect(r.ok).toBe(true);
  });

  test("V2 presented_target_title=null（対象タイトル未表示で捕捉した控え）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const seed = await seed301(ctx, rawDb);
    const r = await tryDone(ctx, seed, {
      presented_instruction: INSTRUCTION,
      presented_answer_mode: "standalone",
      presented_target_subtask_id: seed.targetId,
      presented_confirmation_ids: [seed.targetId],
      presented_target_title: null,
    });
    console.log("V2", JSON.stringify(r));
  });

  test("V3 presented_instruction=null（旧形式控え: 文面なしで読んだ）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const seed = await seed301(ctx, rawDb);
    const r = await tryDone(ctx, seed, {
      presented_instruction: null,
      presented_answer_mode: "standalone",
      presented_target_subtask_id: seed.targetId,
      presented_confirmation_ids: [seed.targetId],
      presented_target_title: TARGET_TITLE,
    });
    console.log("V3", JSON.stringify(r));
  });

  test("V4 presented 全省略（最古形式の控え）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const seed = await seed301(ctx, rawDb);
    const r = await tryDone(ctx, seed, {});
    console.log("V4", JSON.stringify(r));
  });

  test("V5 answer_mode=legacy で送った場合（方式の捕捉違い）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const seed = await seed301(ctx, rawDb);
    const r = await tryDone(ctx, seed, {
      presented_instruction: INSTRUCTION,
      presented_answer_mode: "legacy",
      presented_target_subtask_id: seed.targetId,
      presented_confirmation_ids: [seed.targetId],
      presented_confirmation_titles: [TARGET_TITLE],
      presented_target_title: undefined,
    });
    console.log("V5", JSON.stringify(r));
  });
});
