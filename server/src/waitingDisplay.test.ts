// 確認依頼のライフサイクル表示の回帰テスト
// （item 178 実装ステップ2、subtask 875、2026-11-21）。
//
// 固定する条件：
// - ライフサイクルの段階は構造化レコード（waiting_requests）と
// 引き継ぎ台帳だけから決まる：open → 応答待ち（awaiting_
// response）、resolved で引き継ぎ未処理 → 処理中
// （processing）、引き継ぎが届いた／closed → 完了
// （completed）。依頼が無ければ null。
// 【2026-11-25 item 139 subtask 1396】「表示と状態の不一致」
// の赤字警告は廃止したため、このファイルの不一致検出の
// テストは除去した。確認事項は通常どおり対応待ちへ発行
// する運用で担保する。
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
invocationId: "waiting-display-test",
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

async function createWaitingItem(ctx: Ctx, title: string) {
const { id} = await Actions.createItem.handler(ctx, {
category: "テスト",
title,
status: "対応待ち",
});
await Actions.createSubtask.handler(ctx, {
item_id: id,
title: "実画面で確認する",
people: "オーナー",
waiting_role: "confirmation",
});
return id;
}

describe("waiting_lifecycle の段階", () => {
test("open の間は応答待ち", async () => {
const { ctx, rawDb} = await makeHarness();
const id = await createWaitingItem(ctx, "応答待ちの依頼");
const s = await summaryItem(ctx, id);
expect(s.waiting_lifecycle?.stage).toBe("awaiting_response");
expect(s.waiting_lifecycle?.request_id).toBe(
(await itemRow(rawDb, id)).waitingRequestId!,
);
expect(s.waiting_lifecycle?.resolved_at).toBeNull();
});

test("済みの直後は処理中、引き継ぎが届くと完了になる", async () => {
const { ctx, rawDb} = await makeHarness();
const id = await createWaitingItem(ctx, "処理中を経る依頼");
const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
await Actions.markWaitingDone.handler(ctx, {
item_id: id,
request_id: requestId,
target_version: null,
operation_id: "op-wd-proc-1",
});
// 応答は確定したが、引き継ぎ台帳がまだ delivered でない。
const processing = await summaryItem(ctx, id);
expect(processing.waiting_lifecycle?.stage).toBe("processing");
expect(processing.waiting_lifecycle?.resolved_kind).toBe("done");
expect(processing.waiting_lifecycle?.resolved_at).not.toBeNull();

const claim = await Actions.claimWaitingDoneDeliveries.handler(ctx, {
operation_ids: ["op-wd-proc-1"],
});
expect(claim.claimed).toHaveLength(1);
await Actions.resolveWaitingDoneDeliveries.handler(ctx, {
results: [
{
operation_id: "op-wd-proc-1",
claim_token: claim.claimed[0]!.claim_token,
outcome: "delivered",
},
],
});
const completed = await summaryItem(ctx, id);
expect(completed.waiting_lifecycle?.stage).toBe("completed");
expect(completed.waiting_lifecycle?.resolved_kind).toBe("done");
});

test("やり直しも処理中になり、種別は redo で残る", async () => {
const { ctx, rawDb} = await makeHarness();
const id = await createWaitingItem(ctx, "やり直しの依頼");
const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
await Actions.requestWaitingRedo.handler(ctx, {
item_id: id,
request_id: requestId,
target_version: null,
operation_id: "op-wd-redo-1",
comment: "表示がかぶっている",
});
const s = await summaryItem(ctx, id);
expect(s.waiting_lifecycle?.stage).toBe("processing");
expect(s.waiting_lifecycle?.resolved_kind).toBe("redo");
});

test("応答なしに解除すると完了（終了）で、種別は持たない", async () => {
const { ctx, rawDb} = await makeHarness();
const id = await createWaitingItem(ctx, "解除される依頼");
const requestId = (await itemRow(rawDb, id)).waitingRequestId!;
await Actions.updateItem.handler(ctx, {
id,
status: null,
waiting_request_id: requestId,
});
const s = await summaryItem(ctx, id);
expect(s.waiting_lifecycle?.stage).toBe("completed");
expect(s.waiting_lifecycle?.resolved_kind).toBeNull();
});

test("依頼が無い案件はライフサイクルも不一致も無い", async () => {
const { ctx} = await makeHarness();
const { id} = await Actions.createItem.handler(ctx, {
category: "テスト",
title: "依頼のない案件",
status: null,
});
const s = await summaryItem(ctx, id);
expect(s.waiting_lifecycle).toBeNull();
});
});
