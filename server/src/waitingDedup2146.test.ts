// 登録窓口の冪等キー（dedup_key）の回帰テスト
// （第1ゲーム最終仕様 項目2＋論点A、item 139 subtask 2146
// フェーズ1、2026-12-02）。
//
// 固定する不変条件：
// - 同じ dedup_key の open 依頼への再登録は新規作成せず、既存の
//   request_id を deduplicated=true で返す（依頼は1件だけ）。
// - 補完マージは未入力（NULL）の項目だけを埋め、既存の依頼文
//   など入力済みの項目は後発情報で上書きしない（論点A）。
// - 意味を決める項目（対象バージョン・確認対象）が食い違う
//   同キーの再登録は競合エラーで、状態は変わらない。
// - キーが違う／キーなしで open が既にある場合は、従来どおり
//   「既に未解決の確認依頼があります」エラーで何も変えない。
// - キーの一意性は open の間だけ：解決後は同じキーで新規作成
//   できる（DB の部分ユニークインデックス、migration 0078 が
//   裏側でも保証する）。
// - キーは案件をまたいでも一意：別案件へ同じキーを渡すと、生
//   の UNIQUE エラーではなくアプリ側の衝突エラーになる（sub
//   2202 のレビュー修正）。
// - 空文字 "" は未入力として扱い、後からの補完で埋められる。
//   dedup_key の検証は空白だけのキーを弾く（sub 2202）。
import { describe, expect, test } from "bun:test";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { asc, eq } from "drizzle-orm";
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
    invocationId: "waiting-dedup-2146-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return { ctx, rawDb, client };
}

async function requestsOf(db: Db, itemId: number) {
  return await db
    .select()
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.itemId, itemId))
    .orderBy(asc(schema.waitingRequests.id));
}

async function newItem(ctx: Ctx, title: string) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
  });
  return id;
}

const KEY = "item-x:deliverable-1:v1:confirmation";

describe("createWaitingRequest の冪等キー（sub 2146 フェーズ1）", () => {
  test("D1 同じキーで2回呼んでも依頼は1件だけで、同じ request_id が返る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "冪等キーの基本");
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実機で確認してください",
      dedup_key: KEY,
    });
    expect(first.deduplicated).toBe(false);
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実機で確認してください",
      dedup_key: KEY,
    });
    expect(second.deduplicated).toBe(true);
    expect(second.request_id).toBe(first.request_id);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.dedupKey).toBe(KEY);
    expect(reqs[0]!.state).toBe("open");
  });

  test("D2 補完マージ：未入力の項目だけが埋まり、入力済みは上書きされない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "補完マージ");
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "手順Aで確認してください",
      dedup_key: KEY,
    });
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "手順Bに差し替えたい",
      target_label: "対象X",
      prerequisites: "前提Y",
      done_criteria: "完了条件Z",
      dedup_key: KEY,
    });
    expect(second.deduplicated).toBe(true);
    expect(second.request_id).toBe(first.request_id);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    // 既存の依頼文は維持され、未入力だった項目だけが補完される。
    expect(reqs[0]!.instruction).toBe("手順Aで確認してください");
    expect(reqs[0]!.targetLabel).toBe("対象X");
    expect(reqs[0]!.prerequisites).toBe("前提Y");
    expect(reqs[0]!.doneCriteria).toBe("完了条件Z");
  });

  test("D3 違うキーで open が既にあると従来どおりエラーで無変更", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "別キーはエラー");
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "先行の依頼",
      dedup_key: KEY,
    });
    await expect(
      Actions.createWaitingRequest.handler(ctx, {
        item_id: id,
        instruction: "別の依頼",
        dedup_key: "item-x:deliverable-2:v1:confirmation",
      }),
    ).rejects.toThrow("既に未解決の確認依頼があります");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.instruction).toBe("先行の依頼");
  });

  test("D4 キーなしで open が既にあると従来どおりエラー（既存挙動の維持）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "キーなしは従来どおり");
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "キーなしの依頼",
    });
    expect(first.deduplicated).toBe(false);
    await expect(
      Actions.createWaitingRequest.handler(ctx, {
        item_id: id,
        instruction: "キーなしの2件目",
      }),
    ).rejects.toThrow("既に未解決の確認依頼があります");
    // キー付きの先行依頼に対してキーなしで呼んでも従来どおりエラー。
    const id2 = await newItem(ctx, "キー付き先行にキーなし");
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id2,
      instruction: "キー付きの依頼",
      dedup_key: KEY,
    });
    await expect(
      Actions.createWaitingRequest.handler(ctx, {
        item_id: id2,
        instruction: "キーなしの再送",
      }),
    ).rejects.toThrow("既に未解決の確認依頼があります");
    expect(await requestsOf(rawDb, id)).toHaveLength(1);
    expect(await requestsOf(rawDb, id2)).toHaveLength(1);
  });

  test("D5 解決後は同じキーで新規作成できる（キーの一意性は open の間だけ）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "解決後の再利用");
    await Actions.createSubtask.handler(ctx, {
      item_id: id,
      title: "残っている実作業",
    });
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "1回目の確認",
      target_version: "v1",
      publish: true,
      dedup_key: KEY,
    });
    const done = await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: first.request_id,
      target_version: "v1",
      operation_id: "op-dedup-2146-done-1",
    });
    expect(done.ok).toBe(true);
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "2回目の確認（正当な再確認）",
      target_version: "v1",
      publish: true,
      dedup_key: KEY,
    });
    expect(second.deduplicated).toBe(false);
    expect(second.request_id).not.toBe(first.request_id);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(2);
    expect(reqs[0]!.state).toBe("resolved");
    expect(reqs[1]!.state).toBe("open");
    expect(reqs[1]!.dedupKey).toBe(KEY);
  });

  test("D6 未掲載で作った依頼は、同キーの publish=true 再呼び出しで掲載される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "冪等マージでの掲載");
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "まだ納品前",
      dedup_key: KEY,
    });
    expect(first.published).toBe(false);
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "まだ納品前",
      publish: true,
      dedup_key: KEY,
    });
    expect(second.deduplicated).toBe(true);
    expect(second.published).toBe(true);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.publishedAt).not.toBeNull();
    // 掲載済みへの再呼び出しも冪等成功のまま。
    const third = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "まだ納品前",
      publish: true,
      dedup_key: KEY,
    });
    expect(third.deduplicated).toBe(true);
    expect(third.published).toBe(true);
    expect(await requestsOf(rawDb, id)).toHaveLength(1);
  });

  test("D7 同じキーでも対象バージョンが食い違えば競合エラーで無変更", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "対象バージョン競合");
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "v1 の確認",
      target_version: "v1",
      dedup_key: KEY,
    });
    await expect(
      Actions.createWaitingRequest.handler(ctx, {
        item_id: id,
        instruction: "v2 の確認",
        target_version: "v2",
        dedup_key: KEY,
      }),
    ).rejects.toThrow("同じ冪等キーで対象バージョンまたは確認対象が異なる");
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.targetVersion).toBe("v1");
    expect(reqs[0]!.instruction).toBe("v1 の確認");
  });

  test("D8 対象サブタスク付き（条件付き INSERT 経路）でもキーが保存され冪等に返る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "対象付きの冪等");
    // 実作業を先に作る（確認サブタスクだけの状態で作ると案件が
    // 対応待ちへ自動遷移して従来依頼が生まれ、単独依頼が作れ
    // なくなる。waitingStandaloneResponse.test.ts と同じ作法）。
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
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "対象付きの確認",
      target_subtask_id: confirm.id,
      dedup_key: KEY,
    });
    expect(first.deduplicated).toBe(false);
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "対象付きの確認",
      target_subtask_id: confirm.id,
      dedup_key: KEY,
    });
    expect(second.deduplicated).toBe(true);
    expect(second.request_id).toBe(first.request_id);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.dedupKey).toBe(KEY);
    expect(reqs[0]!.targetSubtaskId).toBe(confirm.id);
  });

  test("D9 DB の部分ユニークインデックスが同キーの open 2件を直接投入でも弾く", async () => {
    const { ctx, client } = await makeHarness();
    const id = await newItem(ctx, "DB保証の確認");
    const insertRaw = async (client: Client, requestId: string) =>
      await client.execute({
        sql: "INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, dedup_key) VALUES (?, ?, 'confirmation', 'open', 1000, 1000, ?)",
        args: [id, requestId, KEY],
      });
    await insertRaw(client, "req-dedup-raw-1");
    await expect(insertRaw(client, "req-dedup-raw-2")).rejects.toThrow();
    // resolved にした後は同じキーでもう1件入れられる。
    await client.execute({
      sql: "UPDATE waiting_requests SET state = 'resolved' WHERE request_id = 'req-dedup-raw-1'",
      args: [],
    });
    await insertRaw(client, "req-dedup-raw-3");
    const rows = await client.execute({
      sql: "SELECT request_id, state FROM waiting_requests WHERE item_id = ? ORDER BY request_id",
      args: [id],
    });
    expect(rows.rows).toHaveLength(2);
  });

  test("D10 別案件へ同じキーを渡すとアプリ側の衝突エラーで、生の UNIQUE エラーは漏れない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const idA = await newItem(ctx, "先行の案件");
    const idB = await newItem(ctx, "別案件への同キー");
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: idA,
      instruction: "先行の依頼",
      dedup_key: KEY,
    });
    const err = await Actions.createWaitingRequest
      .handler(ctx, {
        item_id: idB,
        instruction: "別案件の依頼",
        dedup_key: KEY,
      })
      .then(
        () => null,
        (e: unknown) => e as Error,
      );
    expect(err).not.toBeNull();
    expect(err!.message).toContain(
      "同じ冪等キーが別の案件の未解決の確認依頼で使われています",
    );
    expect(err!.message).not.toMatch(/UNIQUE/i);
    // どちらの案件の状態も変わらない。
    expect(await requestsOf(rawDb, idA)).toHaveLength(1);
    expect(await requestsOf(rawDb, idB)).toHaveLength(0);
  });

  test("D11 空文字で作られた項目は未入力として扱われ、後から補完できる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await newItem(ctx, "空文字の補完");
    const first = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "",
      target_label: "",
      dedup_key: KEY,
    });
    expect(first.deduplicated).toBe(false);
    const second = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実機で確認してください",
      target_label: "対象X",
      dedup_key: KEY,
    });
    expect(second.deduplicated).toBe(true);
    const reqs = await requestsOf(rawDb, id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.instruction).toBe("実機で確認してください");
    expect(reqs[0]!.targetLabel).toBe("対象X");
    // 逆に、入力済みの項目へ空文字を送っても上書きされない。
    const third = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "",
      dedup_key: KEY,
    });
    expect(third.deduplicated).toBe(true);
    const after = await requestsOf(rawDb, id);
    expect(after[0]!.instruction).toBe("実機で確認してください");
  });

  test("D12 dedup_key の検証は空白だけのキーを弾き、前後の空白は除いて扱う", async () => {
    const blank = Actions.createWaitingRequest.request.safeParse({
      item_id: 1,
      dedup_key: "   ",
    });
    expect(blank.success).toBe(false);
    const padded = Actions.createWaitingRequest.request.safeParse({
      item_id: 1,
      dedup_key: "  some-key  ",
    });
    expect(padded.success).toBe(true);
    if (padded.success) {
      expect(padded.data.dedup_key).toBe("some-key");
    }
    const empty = Actions.createWaitingRequest.request.safeParse({
      item_id: 1,
      dedup_key: "",
    });
    expect(empty.success).toBe(false);
  });
});
