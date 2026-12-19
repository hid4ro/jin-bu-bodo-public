// チャット経由の回答で対応待ちを解決する resolveWaitingFromChat
// （item 139 subtask 2337、2026-12-05）のテスト。
//
// 本人の希望（2026-11-19）：対応待ちの「済」「やり直し」は、
// ボードのボタンからでもチャットからでも、どちらの経路で回答
// しても対応待ちから外れる形にする。従来は markWaitingDone／
// requestWaitingRedo が依頼ID＋対象版＋クライアント発行の操作
// IDを要求するため、チャットで本人が答えてもメイン側から依頼
// を閉じられなかった（item 297 で実測）。
//
// このファイルで固定すること：
// - チャット経由の「済み」（従来経路・単独依頼の両方）：対象の
// 特定はサーバー側（request_id 省略可）、操作IDはサーバー発
// 行（chat- 接頭辞）で、解決はボードタップと同じ結果になる
// （確認サブタスク完了・依頼 resolved・受け渡し台帳に載る）
// - チャット経由の「やり直し」：本人の回答文がコメントとして
// 記録され、状態メモへ行が付く。コメ
// ントなしのやり直しは失敗する
// - 二重解決：ボードタップが先でもチャット回答が先でも、後か
// らのチャット解決は失敗ではなく already_resolved で記録済
// みの種別・操作IDを返す。ただし記録済みの種別と違う種別の
// チャット解決は競合エラーで失敗する（同じ operation_id の
// リプレイでも例外にしない。委譲先の再生規則＝種別の違う再
// 送は「operation_id は別の応答に使われています」の誤用エ
// ラー、に揃える）。ボード側の再送規則は従来どおり
// - 対象版の照合：expected_target_version を渡した場合は対象
// 依頼の現在の版と一致しなければ失敗し、状態は変わらない
// （既解決・再生の返却でも照合される）
// - catch 変換の文面契約：resolveWaitingFromChat の catch は
// 委譲先の「この確認依頼は既に応答済みです」という文面に依
// 存して既解決への変換を行う。この文面はモックではなく実ハ
// ンドラ（loadAnswerableWaitingRequest）から出ることを、
// 解決済み依頼へのボード側応答の assertion で固定する（文面
// が変わればこのテストが落ち、catch 側の追随漏れに気づける）
// - operation_id の先行確認：解決済みの操作IDの再送は、案件
// に新しい open 依頼があってもそちらへはぶつけず、記録済み
// の結果を返す。別案件で使われた操作IDは委譲先の誤用エラー
// がそのまま返る（既解決への変換で握りつぶさない）
// - 誤適用防止：別案件の依頼IDを指定した解決は失敗し、どち
// らの依頼も状態が変わらない。依頼が無い案件・未掲載の依頼
// への解決も失敗する
import { describe, expect, test} from "bun:test";
import { createClient} from "@libsql/client";
import { drizzle, type LibSQLDatabase} from "drizzle-orm/libsql";
import { eq} from "drizzle-orm";
import { readdirSync, readFileSync} from "node:fs";
import { join} from "node:path";
import * as schema from "./schema";
import { Actions} from "./actions";
import type { Ctx} from "@hatch/space-sdk";

type Db = LibSQLDatabase<typeof schema>;

async function makeHarness() {
const client = createClient({ url: ":memory:"});
const dir = join(import.meta.dir, "../../drizzle");
const files = readdirSync(dir)
.filter((f) => f.endsWith(".sql"))
.sort();
for (const f of files) {
await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
}
const rawDb = drizzle(client, { schema});
const ctx = {
db: () => rawDb,
slug: "jin-bu-bodo",
invocationId: "waiting-chat-resolve-test",
spaceDir: "/tmp",
blobs: undefined,
invalidateQueries: () => {},
agent: { spawnTask: async () => {}},
executePrivileged: async () => {
throw new Error("privileged unavailable in tests");
},
} as unknown as Ctx;
return { ctx, rawDb};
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

async function requestRow(db: Db, requestId: string) {
const [row] = await db
.select()
.from(schema.waitingRequests)
.where(eq(schema.waitingRequests.requestId, requestId));
return row!;
}

async function operationRows(db: Db) {
return await db.select().from(schema.waitingOperations);
}

// 従来経路（対応待ち案件＋確認サブタスク）の用意。
async function makeLegacyItem(ctx: Ctx) {
const { id} = await Actions.createItem.handler(ctx, {
category: "テスト",
title: "チャット解決（従来経路）",
status: "対応待ち",
});
const confirm = await Actions.createSubtask.handler(ctx, {
item_id: id,
title: "実画面で確認する",
people: "オーナー",
waiting_role: "confirmation",
});
const state = await Actions.getItemWaitingState.handler(ctx, {
item_id: id,
});
return { id, confirm, requestId: state.waiting_request_id!};
}

// 単独依頼（案件はキュー内、掲載済み・対象版あり・対象ひもづけ
// あり）の用意。item 304（チャットで回答が来た単独依頼）の形。
async function makeStandaloneItem(ctx: Ctx) {
const { id} = await Actions.createItem.handler(ctx, {
category: "テスト",
title: "チャット解決（単独依頼）",
status: null,
});
await Actions.createSubtask.handler(ctx, {
item_id: id,
title: "残っている実作業",
});
const confirm = await Actions.createSubtask.handler(ctx, {
item_id: id,
title: "場所を教えて",
people: "オーナー",
waiting_role: "confirmation",
});
const created = await Actions.createWaitingRequest.handler(ctx, {
item_id: id,
instruction: "明日のメテオメンテの場所を教えて",
target_version: "20261206-meteo",
target_subtask_id: confirm.id,
publish: true,
});
return { id, confirm, requestId: created.request_id};
}

describe("チャット経由の対応待ち解決（subtask 2337）", () => {
test("済み（従来経路）：request_id・operation_id 省略でサーバー側が特定・発行して解決する", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, confirm, requestId} = await makeLegacyItem(ctx);

const resolved = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
comment: "見たよ、大丈夫だった",
});
expect(resolved.ok).toBe(true);
expect(resolved.already_resolved).toBe(false);
expect(resolved.already_recorded).toBe(false);
expect(resolved.resolved_kind).toBe("done");
expect(resolved.request_id).toBe(requestId);
// 操作IDはサーバー発行で、チャット経由だと判別できる。
expect(resolved.operation_id.startsWith("chat-")).toBe(true);
expect(resolved.completed_subtask_ids).toContain(confirm.id);
// 確認だけの案件は「済み」で親も完了する（従来経路と同じ）。
expect(resolved.status).toBe("完了");

const item = await itemRow(rawDb, id);
expect(item.status).toBe("完了");
expect(item.waitingRequestId).toBeNull();
const req = await requestRow(rawDb, requestId);
expect(req.state).toBe("resolved");
expect(req.resolvedKind).toBe("done");
expect(req.resolvedOperationId).toBe(resolved.operation_id);
// 応答記録には本人のチャット回答がコメントとして残る。
const ops = await operationRows(rawDb);
expect(ops).toHaveLength(1);
expect(ops[0]!.kind).toBe("done");
expect(ops[0]!.comment).toBe("見たよ、大丈夫だった");
// 受け渡し台帳にも載る（ボードタップと同じ後続処理が起きる）。
const pending = await Actions.listPendingWaitingDone.handler(ctx, {});
expect(
pending.operations.some((o) => o.operation_id === resolved.operation_id),
).toBe(true);
});

test("済み（単独依頼）：対象サブタスクだけ完了し、案件のステータスは変わらない", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, confirm, requestId} = await makeStandaloneItem(ctx);

const resolved = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
request_id: requestId,
comment: "バイクで行くよ。場所は八王子のロイヤルエンフィールド東京ウエスト",
operation_id: "chat-answer-meteo-1",
});
expect(resolved.ok).toBe(true);
expect(resolved.operation_id).toBe("chat-answer-meteo-1");
expect(resolved.completed_subtask_ids).toContain(confirm.id);
// 実作業が残るため親は完了せず、ステータスは null のまま。
expect(resolved.status).toBeNull();

const item = await itemRow(rawDb, id);
expect(item.status).toBeNull();
const req = await requestRow(rawDb, requestId);
expect(req.state).toBe("resolved");
expect(req.resolvedKind).toBe("done");
const ops = await operationRows(rawDb);
expect(ops).toHaveLength(1);
expect(ops[0]!.comment).toContain("八王子");
});

test("やり直し：本人の回答文が記録され、案件はキューへ戻る。コメントなしは失敗", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeLegacyItem(ctx);

// コメントなしのやり直しは失敗し、依頼は open のまま。
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "redo",
}),
).rejects.toThrow();
expect((await requestRow(rawDb, requestId)).state).toBe("open");

const resolved = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "redo",
comment: "バーの色が前の版と違う。直して",
});
expect(resolved.ok).toBe(true);
expect(resolved.resolved_kind).toBe("redo");
expect(resolved.already_resolved).toBe(false);

const item = await itemRow(rawDb, id);
expect(item.status).toBeNull();
expect(item.statusNote).toContain("");
expect(item.statusNote).toContain("バーの色が前の版と違う。直して");
const req = await requestRow(rawDb, requestId);
expect(req.state).toBe("resolved");
expect(req.resolvedKind).toBe("redo");
// 受け渡し台帳（やり直し）にも載る。
const pending = await Actions.listPendingWaitingRedo.handler(ctx, {});
expect(
pending.operations.some((o) => o.operation_id === resolved.operation_id),
).toBe(true);
});

test("二重解決（ボードタップが先）：同じ種別のチャット解決は already_resolved で記録済みの内容を返す", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeLegacyItem(ctx);

// 先にボードタップ（従来の markWaitingDone）で解決する。
const board = await Actions.markWaitingDone.handler(ctx, {
item_id: id,
request_id: requestId,
target_version: null,
operation_id: "op-board-tap-1",
});
expect(board.already_recorded).toBe(false);

// 既存の応答に別のコメントを添えても記録されたことにはならない。
await expect(Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
request_id: requestId,
operation_id: "chat-after-board",
kind: "done",
comment: "チャットでも見たよ",
})).rejects.toThrow("今回のコメントは記録されませんでした");

const chat = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
});
expect(chat.ok).toBe(true);
expect(chat.already_resolved).toBe(true);
expect(chat.resolved_kind).toBe("done");
expect(chat.operation_id).toBe("op-board-tap-1");
// 応答記録はボードタップの1件だけ（チャット側は作らない）。
const ops = await operationRows(rawDb);
expect(ops).toHaveLength(1);
expect(ops[0]!.operationId).toBe("op-board-tap-1");
});

test("種別不一致：記録済みの種別と違うチャット解決は競合エラーで失敗し、状態が変わらない", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeLegacyItem(ctx);

// 先にボードタップで「済み」にする。
await Actions.markWaitingDone.handler(ctx, {
item_id: id,
request_id: requestId,
target_version: null,
operation_id: "op-board-tap-kind",
});

// 種別の違うチャット解決（やり直し）は、冪等成功に丸めず
// 競合エラーで失敗する。
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "redo",
comment: "やっぱり直して",
}),
).rejects.toThrow("応答済み");
expect((await requestRow(rawDb, requestId)).state).toBe("resolved");
expect((await requestRow(rawDb, requestId)).resolvedKind).toBe("done");
expect(await operationRows(rawDb)).toHaveLength(1);
expect((await itemRow(rawDb, id)).status).toBe("完了");
});

test("種別不一致（逆向き）：チャットでやり直し済みの依頼へ、別の操作IDで済みを送ると競合エラーになる", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeLegacyItem(ctx);

const first = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "redo",
comment: "直してほしい",
operation_id: "chat-redo-first",
});
expect(first.resolved_kind).toBe("redo");

await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
operation_id: "chat-done-second",
}),
).rejects.toThrow("応答済み");
expect((await requestRow(rawDb, requestId)).resolvedKind).toBe("redo");
expect(await operationRows(rawDb)).toHaveLength(1);
});

test("同じ operation_id のリプレイでも、種別が違えば競合エラーになる（委譲先の再生規則と同じ）", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeLegacyItem(ctx);

const first = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
operation_id: "chat-replay-kind",
});
expect(first.resolved_kind).toBe("done");

// 同じ操作IDでも種別を変えた再送は、委譲先の再生規則（種
// 別の違う再送は「operation_id は別の応答に使われていま
// す」の誤用エラー）に揃えて競合エラーにする。新しい応答
// は作らず、記録も依頼も変わらない。
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "redo",
comment: "再送で種別がずれた",
operation_id: "chat-replay-kind",
}),
).rejects.toThrow("応答済み");
expect((await requestRow(rawDb, requestId)).resolvedKind).toBe("done");
expect(await operationRows(rawDb)).toHaveLength(1);

// 同じ操作ID・同じ種別の再送は従来どおり再生になり、記録
// 済みの結果を返す（違いは種別だけであることの確認）。
const replay = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
operation_id: "chat-replay-kind",
});
expect(replay.ok).toBe(true);
expect(replay.already_resolved).toBe(true);
expect(replay.resolved_kind).toBe("done");
expect(replay.operation_id).toBe("chat-replay-kind");
expect(replay.completed_subtask_ids).toEqual(first.completed_subtask_ids);
expect(await operationRows(rawDb)).toHaveLength(1);
});

for (const kind of ["done", "redo"] as const) {
  test(`${kind}: 同じ操作IDでの再送は記録済みコメントと照合する`, async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id, requestId } = await makeLegacyItem(ctx);
    const args = { item_id: id, request_id: requestId, kind, operation_id: "chat-comment-replay" };
    await Actions.resolveWaitingFromChat.handler(ctx, { ...args, comment: " 最初の回答 " });
    await expect(Actions.resolveWaitingFromChat.handler(ctx, args))
      .rejects.toThrow("再送には記録済みのコメントを指定してください");
    await expect(Actions.resolveWaitingFromChat.handler(ctx, {
      ...args, comment: "別の回答",
    })).rejects.toThrow("別のコメントで記録");
    const replay = await Actions.resolveWaitingFromChat.handler(ctx, { ...args, comment: "最初の回答" });
    expect(replay.already_recorded).toBe(true);
    expect((await operationRows(rawDb)).map((op) => op.comment)).toEqual(["最初の回答"]);
  });
}

test("終了済みの依頼でも、同じ操作IDの種別不一致を先に返す", async () => {
  const { ctx, rawDb } = await makeHarness();
  const { id, requestId } = await makeStandaloneItem(ctx);
  const args = { item_id: id, request_id: requestId, operation_id: "chat-closed-replay" };
  await Actions.resolveWaitingFromChat.handler(ctx, { ...args, kind: "done" });
  await rawDb.update(schema.waitingRequests).set({ state: "closed" })
    .where(eq(schema.waitingRequests.requestId, requestId));
  await expect(Actions.resolveWaitingFromChat.handler(ctx, {
    ...args, kind: "redo", comment: "別の種別",
  })).rejects.toThrow("operation_id は別の応答に使われています");
});

test("空文字の対象版は版なしと区別し、やり直しの status は未記録を返す", async () => {
  const { ctx, rawDb } = await makeHarness();
  const { id, requestId } = await makeStandaloneItem(ctx);
  await Actions.updateItem.handler(ctx, { id, status: "結果待ち" });
  await rawDb.update(schema.waitingRequests).set({ targetVersion: "" })
    .where(eq(schema.waitingRequests.requestId, requestId));
  const args = { item_id: id, request_id: requestId, kind: "redo" as const, comment: "修正希望" };
  await expect(Actions.resolveWaitingFromChat.handler(ctx, {
    ...args, expected_target_version: null,
  })).rejects.toThrow("対象版");
  const result = await Actions.resolveWaitingFromChat.handler(ctx, {
    ...args, expected_target_version: "",
  });
  expect(result.status).toBeNull();
  expect((await itemRow(rawDb, id)).status).toBe("結果待ち");
});

test("expected_target_version：一致すれば解決し、不一致なら失敗して状態が変わらない", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeStandaloneItem(ctx);

// 見ていた版と違う版を渡すと失敗し、依頼は open のまま。
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
request_id: requestId,
expected_target_version: "20261207-other",
}),
).rejects.toThrow("対象版");
expect((await requestRow(rawDb, requestId)).state).toBe("open");
expect(await operationRows(rawDb)).toHaveLength(0);

// 版なしのつもりで渡した場合も、版のある依頼とは一致しない。
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
request_id: requestId,
expected_target_version: null,
}),
).rejects.toThrow("対象版");
expect((await requestRow(rawDb, requestId)).state).toBe("open");

// 一致する版なら解決する。
const resolved = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
request_id: requestId,
expected_target_version: "20261206-meteo",
comment: "八王子で合ってる",
});
expect(resolved.ok).toBe(true);
expect((await requestRow(rawDb, requestId)).state).toBe("resolved");
});

test("expected_target_version：operation_id 先行確認の経路でも照合され、不一致なら記録済みの結果を返さない", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeStandaloneItem(ctx);

const first = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
request_id: requestId,
comment: "場所は八王子",
operation_id: "chat-ver-replay-1",
expected_target_version: "20261206-meteo",
});
expect(first.already_resolved).toBe(false);

// 先行確認ルート（operation_id 一致→記録済みの結果を返す
// 経路）でも、見た版が違えば結果を返さず失敗する。素通り
// すると、裏で版が差し替わった依頼の解決を「見た版への回
// 答」として誤認してしまう。
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
comment: "場所は八王子",
operation_id: "chat-ver-replay-1",
expected_target_version: "20261207-other",
}),
).rejects.toThrow("対象版");

// operation_id を省略し、対象特定→既解決で返す経路でも同
// じく不一致は失敗する。
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
expected_target_version: "20261207-other",
}),
).rejects.toThrow("対象版");

// 一致する版なら、先行確認ルートでも記録済みの結果が返る。
const replay = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
comment: "場所は八王子",
operation_id: "chat-ver-replay-1",
expected_target_version: "20261206-meteo",
});
expect(replay.ok).toBe(true);
expect(replay.already_resolved).toBe(true);
expect(replay.request_id).toBe(requestId);
expect(await operationRows(rawDb)).toHaveLength(1);
});

test("operation_id の先行確認：解決済みの操作IDの再送は、新しい open 依頼ではなく記録済みの結果を返す", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeStandaloneItem(ctx);

const first = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
request_id: requestId,
comment: "場所は八王子",
operation_id: "chat-answer-first-1",
});
expect(first.already_resolved).toBe(false);

// 同じ案件に2件目の依頼（open）を発行する。
const confirm2 = await Actions.createSubtask.handler(ctx, {
item_id: id,
title: "持ち物を教えて",
people: "オーナー",
waiting_role: "confirmation",
});
const second = await Actions.createWaitingRequest.handler(ctx, {
item_id: id,
instruction: "明日の持ち物を教えて",
target_subtask_id: confirm2.id,
publish: true,
});

// request_id を省略して1件目の操作IDを再送すると、対象特
// 定では2件目の open 依頼が選ばれてしまうところを、先行
// 確認が1件目の記録済み結果を返す。2件目には触らない。
const replay = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
comment: "場所は八王子",
operation_id: "chat-answer-first-1",
});
expect(replay.ok).toBe(true);
expect(replay.already_resolved).toBe(true);
expect(replay.request_id).toBe(requestId);
expect(replay.operation_id).toBe("chat-answer-first-1");
expect((await requestRow(rawDb, second.request_id)).state).toBe("open");
expect(await operationRows(rawDb)).toHaveLength(1);
});

test("別案件で使われた operation_id は、委譲先の誤用エラーがそのまま返り対象は変わらない", async () => {
const { ctx, rawDb} = await makeHarness();
const a = await makeStandaloneItem(ctx);
const b = await makeStandaloneItem(ctx);

// 案件Aの依頼を操作IDつきで解決する。
await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: a.id,
kind: "done",
request_id: a.requestId,
operation_id: "chat-shared-op",
});

// 同じ操作IDを案件Bの open な依頼へぶつけると、既解決への
// 変換で握りつぶされず、委譲先の「別の応答に使われていま
// す」がそのまま返る。Bの依頼は open のまま。
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: b.id,
kind: "done",
request_id: b.requestId,
operation_id: "chat-shared-op",
}),
).rejects.toThrow("別の応答に使われています");
expect((await requestRow(rawDb, b.requestId)).state).toBe("open");
expect(await operationRows(rawDb)).toHaveLength(1);
});

test("二重解決（チャットが先）：同じ操作IDの再送は再生、ボード側の別操作IDは従来どおり失敗", async () => {
const { ctx, rawDb} = await makeHarness();
const { id, requestId} = await makeLegacyItem(ctx);

const first = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
operation_id: "chat-answer-dup-1",
});
expect(first.already_resolved).toBe(false);

// 同じチャット回答の再送（同じ操作ID）は既解決として返る。
const resent = await Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
operation_id: "chat-answer-dup-1",
});
expect(resent.ok).toBe(true);
expect(resent.already_resolved).toBe(true);
expect(resent.operation_id).toBe("chat-answer-dup-1");
expect(resent.completed_subtask_ids).toEqual(
first.completed_subtask_ids,
);

// ボード側から別操作IDで応答しても、解決済みのため従来どお
// り失敗し、二重の応答記録は作られない。エラーの文面は実ハ
// ンドラ（loadAnswerableWaitingRequest）の「既に応答済み
// です」で固定する：resolveWaitingFromChat の catch はこの
// 文面に依存して既解決への変換を行うため、文面が変わったら
// このテストが落ちて catch 側の追随漏れに気づける（モック
// 文言ではなく実コードの文面を通す形）。
await expect(
Actions.markWaitingDone.handler(ctx, {
item_id: id,
request_id: requestId,
target_version: null,
operation_id: "op-board-after-chat",
}),
).rejects.toThrow("この確認依頼は既に応答済みです");
await expect(
Actions.requestWaitingRedo.handler(ctx, {
item_id: id,
request_id: requestId,
target_version: null,
operation_id: "op-board-redo-after-chat",
comment: "やっぱり直して",
}),
).rejects.toThrow("この確認依頼は既に応答済みです");
const ops = await operationRows(rawDb);
expect(ops).toHaveLength(1);
expect(ops[0]!.operationId).toBe("chat-answer-dup-1");
});

test("誤適用防止：別案件の依頼IDを指定した解決は失敗し、両方の依頼が変わらない", async () => {
const { ctx, rawDb} = await makeHarness();
const a = await makeLegacyItem(ctx);
const b = await makeStandaloneItem(ctx);

await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: a.id,
kind: "done",
request_id: b.requestId,
}),
).rejects.toThrow();
expect((await requestRow(rawDb, a.requestId)).state).toBe("open");
expect((await requestRow(rawDb, b.requestId)).state).toBe("open");
expect(await operationRows(rawDb)).toHaveLength(0);
expect((await itemRow(rawDb, a.id)).status).toBe("対応待ち");
});

test("依頼が無い案件・未掲載の依頼への解決は失敗する", async () => {
const { ctx, rawDb} = await makeHarness();
// 依頼が1件も無い案件。
const { id: noReqId} = await Actions.createItem.handler(ctx, {
category: "テスト",
title: "依頼なし",
status: null,
});
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: noReqId,
kind: "done",
}),
).rejects.toThrow();

// 未掲載（publish: false）の単独依頼はチャットでも解決できない。
const { id} = await Actions.createItem.handler(ctx, {
category: "テスト",
title: "未掲載の依頼",
status: null,
});
await Actions.createSubtask.handler(ctx, {
item_id: id,
title: "残っている実作業",
});
const created = await Actions.createWaitingRequest.handler(ctx, {
item_id: id,
instruction: "まだ納品前",
publish: false,
});
await expect(
Actions.resolveWaitingFromChat.handler(ctx, {
item_id: id,
kind: "done",
}),
).rejects.toThrow("未掲載");
expect((await requestRow(rawDb, created.request_id)).state).toBe(
"open",
);
expect(await operationRows(rawDb)).toHaveLength(0);
});
});
