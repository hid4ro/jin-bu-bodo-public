// 第3ゲーム土台マイグレーション（0079）のテスト（item 139
// subtask 2147、2026-12-02）。
//
// 固定する条件：
// - 全マイグレーションを順に適用した DB に、第3ゲームの4テー
//   ブル（dispatch_rights / start_requests / delegation_records
//   / followup_candidates）が存在する。
// - delegation_records.execution_kind は NOT NULL（論点D：登録
//   時に必須）。
// - dedup 系の一意制約が効く：同じ attempt_id の起動権、同じ
//   dedup_key の起動要求・確認候補、同じ external_id の委託レ
//   コードは2件目を登録できない。
// - ただし dedup_key の一意性は「生きている間」だけ（sub
//   2202 のレビュー修正で部分ユニーク化）：起動要求は done／
//   expired の後、確認候補は promoted／dismissed の後に、同
//   じキーで再登録できる。
// - dispatch_rights の live な行（acquiring / unknown /
//   running）は同じサブタスクに1件だけ（部分一意索引）。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

async function makeDb() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  return client;
}

async function tableNames(client: Awaited<ReturnType<typeof makeDb>>) {
  const res = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  return res.rows.map((r) => String(r.name));
}

describe("migration 0079：第3ゲームの土台テーブル", () => {
  test("4テーブルが存在する", async () => {
    const client = await makeDb();
    const names = await tableNames(client);
    expect(names).toContain("dispatch_rights");
    expect(names).toContain("start_requests");
    expect(names).toContain("delegation_records");
    expect(names).toContain("followup_candidates");
  });

  test("delegation_records.execution_kind は NOT NULL", async () => {
    const client = await makeDb();
    const res = await client.execute(
      "PRAGMA table_info(delegation_records)",
    );
    const col = res.rows.find((r) => String(r.name) === "execution_kind");
    expect(col).toBeDefined();
    expect(Number(col!.notnull)).toBe(1);
  });

  test("attempt_id の重複登録はできない", async () => {
    const client = await makeDb();
    const insert = () =>
      client.execute(
        "INSERT INTO dispatch_rights (subtask_id, attempt_id, created_at, updated_at) VALUES (1, 'att-1', 0, 0)",
      );
    await insert();
    await expect(insert()).rejects.toThrow();
  });

  test("live な起動権は同じサブタスクに1件だけ（終了した行は別）", async () => {
    const client = await makeDb();
    await client.execute(
      "INSERT INTO dispatch_rights (subtask_id, attempt_id, state, created_at, updated_at) VALUES (7, 'att-a', 'running', 0, 0)",
    );
    await expect(
      client.execute(
        "INSERT INTO dispatch_rights (subtask_id, attempt_id, state, created_at, updated_at) VALUES (7, 'att-b', 'acquiring', 0, 0)",
      ),
    ).rejects.toThrow();
    // 終了した試行の行は live ではないので共存できる。
    await client.execute(
      "INSERT INTO dispatch_rights (subtask_id, attempt_id, state, created_at, updated_at) VALUES (7, 'att-c', 'ended', 0, 0)",
    );
  });

  test("起動要求と確認候補の dedup_key、委託の external_id は一意", async () => {
    const client = await makeDb();
    await client.execute(
      "INSERT INTO start_requests (request_kind, dedup_key, created_at_ms, deadline_at_ms, created_at, updated_at) VALUES ('subtask', 'k1', 0, 1000, 0, 0)",
    );
    await expect(
      client.execute(
        "INSERT INTO start_requests (request_kind, dedup_key, created_at_ms, deadline_at_ms, created_at, updated_at) VALUES ('subtask', 'k1', 0, 1000, 0, 0)",
      ),
    ).rejects.toThrow();

    await client.execute(
      "INSERT INTO followup_candidates (dedup_key, parent_item_id, kind, source, title, created_at, updated_at) VALUES ('followup:1:fix:v1', 1, 'fix', 'prose', '候補', 0, 0)",
    );
    await expect(
      client.execute(
        "INSERT INTO followup_candidates (dedup_key, parent_item_id, kind, source, title, created_at, updated_at) VALUES ('followup:1:fix:v1', 1, 'fix', 'prose', '候補', 0, 0)",
      ),
    ).rejects.toThrow();

    await client.execute(
      "INSERT INTO delegation_records (external_id, registered_at_ms, created_at, updated_at) VALUES ('agent-1', 0, 0, 0)",
    );
    await expect(
      client.execute(
        "INSERT INTO delegation_records (external_id, registered_at_ms, created_at, updated_at) VALUES ('agent-1', 0, 0, 0)",
      ),
    ).rejects.toThrow();
  });

  test("起動要求は done／expired の後に同じ dedup_key で再登録できる（未処理の間は一意）", async () => {
    const client = await makeDb();
    const insertReq = (key: string) =>
      client.execute(
        `INSERT INTO start_requests (request_kind, dedup_key, created_at_ms, deadline_at_ms, created_at, updated_at) VALUES ('reevaluate', '${key}', 0, 1000, 0, 0)`,
      );
    // pending の間は同じキー（定数キー start:reevaluate 相当）を
    // 2件目は登録できない。
    await insertReq("start:reevaluate");
    await expect(insertReq("start:reevaluate")).rejects.toThrow();
    // done になった後は、同じキーで次の再評価要求を登録できる。
    await client.execute(
      "UPDATE start_requests SET state = 'done' WHERE dedup_key = 'start:reevaluate'",
    );
    await insertReq("start:reevaluate");
    // waiting（理由つき待機）も未処理なので一意の対象のまま。
    await client.execute(
      "UPDATE start_requests SET state = 'waiting' WHERE dedup_key = 'start:reevaluate' AND state = 'pending'",
    );
    await expect(insertReq("start:reevaluate")).rejects.toThrow();
    // expired になった後も再登録できる。
    await client.execute(
      "UPDATE start_requests SET state = 'expired' WHERE dedup_key = 'start:reevaluate' AND state = 'waiting'",
    );
    await insertReq("start:reevaluate");
    const res = await client.execute(
      "SELECT state FROM start_requests WHERE dedup_key = 'start:reevaluate' ORDER BY id",
    );
    expect(res.rows.map((r) => String(r.state))).toEqual([
      "done",
      "expired",
      "pending",
    ]);
  });

  test("確認候補は promoted／dismissed の後に同じ dedup_key で再登録できる（candidate の間は一意）", async () => {
    const client = await makeDb();
    const insertCand = () =>
      client.execute(
        "INSERT INTO followup_candidates (dedup_key, parent_item_id, kind, source, title, created_at, updated_at) VALUES ('followup:1:fix:v1', 1, 'fix', 'prose', '候補', 0, 0)",
      );
    await insertCand();
    await expect(insertCand()).rejects.toThrow();
    // 昇格した候補のキーは再利用できる。
    await client.execute(
      "UPDATE followup_candidates SET state = 'promoted' WHERE dedup_key = 'followup:1:fix:v1'",
    );
    await insertCand();
    await expect(insertCand()).rejects.toThrow();
    // 却下した候補のキーも再利用できる。
    await client.execute(
      "UPDATE followup_candidates SET state = 'dismissed' WHERE dedup_key = 'followup:1:fix:v1' AND state = 'candidate'",
    );
    await insertCand();
    const res = await client.execute(
      "SELECT COUNT(*) AS n FROM followup_candidates WHERE dedup_key = 'followup:1:fix:v1'",
    );
    expect(Number(res.rows[0]!.n)).toBe(3);
  });
});
