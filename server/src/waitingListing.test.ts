// 対応待ちの掲載判定（依頼単位）の回帰テスト（対応待ち判定
// リファイン実装1、item 139 subtask 974、2026-11-22、Codex先生の
// 設計：codex_waiting_refine_20261122.md §1）。
//
// 固定する受け入れ条件：
// - 未納品では出ない：未掲載（published_at が null）の依頼は
//   open でも waiting_listed = false で、本人の一覧に出ない。
// - 納品したら元案件の作業中でも出る：元案件にエージェント側の
//   未完了サブタスクが残り、ステータスが対応待ちでなくても、
//   掲載済みの依頼があれば waiting_listed = true になる。
// - 従来経路（ステータスを対応待ちへ移す）で生まれた依頼は、
//   遷移自体が納品の確定点なので掲載済みで生まれ、従来どおり
//   waiting_listed = true になる。
// - 取り下げ（unpublish）で一覧から外れ、再掲載（publish）で
//   戻る。publish / unpublish は冪等。
// - 依頼は情報（instruction / target_label / target_version /
//   prerequisites / done_criteria）をレコードに保持し、一覧の
//   waiting_request にそのまま載る。
// - 二重作成・別案件の依頼IDでの publish は失敗し、何も変えない。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

async function makeHarness(skipFiles: string[] = []) {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && !skipFiles.includes(f))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "waiting-listing-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return { ctx, rawDb, client, dir };
}

async function summaryItem(ctx: Ctx, id: number) {
  const summary = await Actions.listSummary.handler(ctx, {
    now_local: "2026-11-22T15:00:00",
    now_ms: 1795330800000,
    today_start_local: "2026-11-22T00:00:00",
    today_end_local: "2026-11-22T23:59:59",
    report_seen_ms: 0,
  });
  return summary.items.find((i) => i.id === id)!;
}

async function fullItem(ctx: Ctx, id: number) {
  const list = await Actions.listItems.handler(ctx, {});
  return list.items.find((i) => i.id === id)!;
}

// 元案件にエージェント側の作業が残っている案件（ステータスなし、
// 未完了の通常サブタスクあり）を作る。
async function createBusyItem(ctx: Ctx, title: string) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
  });
  await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "エージェント側の残作業",
    people: "みゅーちゃん",
  });
  return id;
}

describe("掲載判定は依頼単位", () => {
  test("未納品では出ない：未掲載の依頼は open でも一覧に出ない", async () => {
    const { ctx } = await makeHarness();
    const id = await createBusyItem(ctx, "未納品の依頼を持つ案件");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "ビルドが届いたら実機で確認する",
      target_label: "サンプルアプリ",
      target_version: "v3.9.22",
    });
    expect(created.published).toBe(false);

    const s = await summaryItem(ctx, id);
    expect(s.waiting_listed).toBe(false);
    expect(s.waiting_request?.request_id).toBe(created.request_id);
    expect(s.waiting_request?.published).toBe(false);
    expect(s.waiting_request?.published_at).toBeNull();
    const f = await fullItem(ctx, id);
    expect(f.waiting_listed).toBe(false);
  });

  test("納品したら元案件の作業中でも出る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createBusyItem(ctx, "作業中に依頼が出る案件");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "実機で吹き出しの表示を確認する",
      target_label: "マスコットアプリ",
      target_version: "v3.9.22",
      prerequisites: "最新版APKのインストール",
      done_criteria: "表示が崩れていなければ済み",
    });
    const published = await Actions.publishWaitingRequest.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
    });
    expect(published.already_published).toBe(false);

    const s = await summaryItem(ctx, id);
    // 案件はステータスなし・未完了サブタスクありのまま。
    expect(s.status).toBeNull();
    expect(s.waiting_listed).toBe(true);
    expect(s.waiting_request?.published).toBe(true);
    expect(s.waiting_request?.published_at).not.toBeNull();
    // 依頼の情報がそのまま載る。
    expect(s.waiting_request?.instruction).toBe(
      "実機で吹き出しの表示を確認する",
    );
    expect(s.waiting_request?.target_label).toBe("マスコットアプリ");
    expect(s.waiting_request?.target_version).toBe("v3.9.22");
    expect(s.waiting_request?.prerequisites).toBe(
      "最新版APKのインストール",
    );
    expect(s.waiting_request?.done_criteria).toBe(
      "表示が崩れていなければ済み",
    );
    // 依頼はレコード単独で持ち、items.waiting_request_id には
    // 載らない（migration 0025 の不変条件：その列は対応待ちの
    // ときだけ保持できる）。
    const [item] = await rawDb
      .select({ waitingRequestId: schema.items.waitingRequestId })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    expect(item!.waitingRequestId).toBeNull();
  });

  test("単独の依頼がある案件が対応待ちへ移ると、単独依頼は差し替えで閉じる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createBusyItem(ctx, "差し替えられる単独依頼");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "先に作った単独の依頼",
      publish: true,
    });
    expect((await summaryItem(ctx, id)).waiting_listed).toBe(true);

    // 従来経路で対応待ちへ移すと、新しい依頼IDが発行され、
    // 単独の依頼は closed（差し替え）になる。open は最大1件。
    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const rows = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id));
    const standalone = rows.find((r) => r.requestId === created.request_id)!;
    expect(standalone.state).toBe("closed");
    const open = rows.filter((r) => r.state === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.requestId).not.toBe(created.request_id);
    const s = await summaryItem(ctx, id);
    expect(s.waiting_listed).toBe(true);
    expect(s.waiting_request?.request_id).toBe(open[0]!.requestId);
  });

  test("作成時に publish: true なら最初から出る", async () => {
    const { ctx } = await makeHarness();
    const id = await createBusyItem(ctx, "即掲載の依頼");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "届いている資料を確認する",
      publish: true,
    });
    expect(created.published).toBe(true);
    const s = await summaryItem(ctx, id);
    expect(s.waiting_listed).toBe(true);
  });

  test("従来経路（対応待ちへの遷移）の依頼は掲載済みで生まれる", async () => {
    const { ctx } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "従来経路の依頼",
      status: "対応待ち",
    });
    const s = await summaryItem(ctx, id);
    expect(s.waiting_listed).toBe(true);
    expect(s.waiting_request?.published).toBe(true);
    expect(s.waiting_request?.published_at).not.toBeNull();
  });

  test("取り下げで外れ、再掲載で戻る。どちらも冪等", async () => {
    const { ctx } = await makeHarness();
    const id = await createBusyItem(ctx, "取り下げと再掲載");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "確認する",
      publish: true,
    });
    expect((await summaryItem(ctx, id)).waiting_listed).toBe(true);

    const un = await Actions.unpublishWaitingRequest.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
    });
    expect(un.already_unpublished).toBe(false);
    const after = await summaryItem(ctx, id);
    expect(after.waiting_listed).toBe(false);
    // 取り下げても依頼自体は open のまま残る。
    expect(after.waiting_request?.state).toBe("open");

    const un2 = await Actions.unpublishWaitingRequest.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
    });
    expect(un2.already_unpublished).toBe(true);

    const pub = await Actions.publishWaitingRequest.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
    });
    expect(pub.already_published).toBe(false);
    expect((await summaryItem(ctx, id)).waiting_listed).toBe(true);
    const pub2 = await Actions.publishWaitingRequest.handler(ctx, {
      item_id: id,
      request_id: created.request_id,
    });
    expect(pub2.already_published).toBe(true);
  });

  test("二重作成は失敗し、既存の依頼は変わらない", async () => {
    const { ctx } = await makeHarness();
    const id = await createBusyItem(ctx, "二重作成の防止");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "最初の依頼",
    });
    await expect(
      Actions.createWaitingRequest.handler(ctx, {
        item_id: id,
        instruction: "二つ目の依頼",
      }),
    ).rejects.toThrow();
    const s = await summaryItem(ctx, id);
    expect(s.waiting_request?.request_id).toBe(created.request_id);
    expect(s.waiting_request?.instruction).toBe("最初の依頼");
  });

  test("別案件の依頼IDでの publish は失敗し、何も変えない", async () => {
    const { ctx } = await makeHarness();
    const idA = await createBusyItem(ctx, "案件A");
    const idB = await createBusyItem(ctx, "案件B");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: idA,
      instruction: "Aの依頼",
    });
    await expect(
      Actions.publishWaitingRequest.handler(ctx, {
        item_id: idB,
        request_id: created.request_id,
      }),
    ).rejects.toThrow();
    expect((await summaryItem(ctx, idA)).waiting_listed).toBe(false);
  });

  test("解決済みの依頼は publish できない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { id } = await Actions.createItem.handler(ctx, {
      category: "テスト",
      title: "解決済みの依頼",
      status: "対応待ち",
    });
    const [item] = await rawDb
      .select({ waitingRequestId: schema.items.waitingRequestId })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    const requestId = item!.waitingRequestId!;
    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: requestId,
      target_version: null,
      operation_id: "op-listing-resolved-1",
    });
    await expect(
      Actions.publishWaitingRequest.handler(ctx, {
        item_id: id,
        request_id: requestId,
      }),
    ).rejects.toThrow();
  });
});

// ===== レビュー指摘の修正（item 139 subtask 1055、2026-11-22、
// Codex先生のレビュー：要修正・高2件＋中1件）=====
// 指摘2（高）：案件ごとに open は最大1件を DB で保証する
// （migration 0056 の部分ユニークインデックス＋差し替えの単一
// トリガー化）。並行作成でも open が2件できないこと、差し替えを
// 繰り返しても open が常に1件であること、既存の重複 open が
// migration で安全に畳まれることを固定する。
// 指摘3（中）：publish / unpublish は更新結果を RETURNING で
// 確認し、競合時は再照合して「冪等成功」と「競合」を分ける。
// 読み取りの後に終了した依頼へ成功を返さないことを固定する。
describe("レビュー指摘の修正（subtask 1055）", () => {
  test("DB制約：open は案件ごとに最大1件（直接 INSERT でも作れない）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createBusyItem(ctx, "DB制約で open を守る案件");
    await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "最初の依頼",
    });
    // アクションを経由しない直接 INSERT でも、2件目の open は
    // 部分ユニークインデックスに弾かれる。
    await expect(
      (async () => {
        await rawDb.insert(schema.waitingRequests).values({
          itemId: id,
          requestId: "raw-second-open",
          kind: "confirmation",
          state: "open",
        });
      })(),
    ).rejects.toThrow();
    // 部分インデックスの対象は open だけ：closed の履歴行は作れる。
    await rawDb.insert(schema.waitingRequests).values({
      itemId: id,
      requestId: "raw-closed-history",
      kind: "confirmation",
      state: "closed",
    });
    const opens = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id));
    expect(opens.filter((r) => r.state === "open")).toHaveLength(1);
  });

  test("並行作成でも open は1件だけ（片方は失敗する）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createBusyItem(ctx, "並行作成される案件");
    const results = await Promise.allSettled([
      Actions.createWaitingRequest.handler(ctx, {
        item_id: id,
        instruction: "並行の依頼1",
      }),
      Actions.createWaitingRequest.handler(ctx, {
        item_id: id,
        instruction: "並行の依頼2",
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const opens = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id));
    expect(opens.filter((r) => r.state === "open")).toHaveLength(1);
  });

  test("差し替えを繰り返しても open は常に1件", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createBusyItem(ctx, "差し替えを繰り返す案件");
    const openIds = async () => {
      const rows = await rawDb
        .select()
        .from(schema.waitingRequests)
        .where(eq(schema.waitingRequests.itemId, id));
      return rows.filter((r) => r.state === "open").map((r) => r.requestId);
    };
    const currentRequestId = async () => {
      const [item] = await rawDb
        .select({ waitingRequestId: schema.items.waitingRequestId })
        .from(schema.items)
        .where(eq(schema.items.id, id));
      return item!.waitingRequestId!;
    };

    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const first = await currentRequestId();
    expect(await openIds()).toEqual([first]);

    await Actions.markWaitingDone.handler(ctx, {
      item_id: id,
      request_id: first,
      target_version: null,
      operation_id: "op-1055-replace-1",
    });
    expect(await openIds()).toEqual([]);

    // 再び対応待ちへ入ると新しい依頼が発行され、open はその1件
    // だけ（単一トリガーが終了→発行の順序で確定させる）。
    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const second = await currentRequestId();
    expect(second).not.toBe(first);
    expect(await openIds()).toEqual([second]);
    const rows = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id));
    expect(rows.find((r) => r.requestId === first)?.state).toBe("resolved");
  });

  test("publish の競合：別の publish と重なっても冪等に成功する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createBusyItem(ctx, "publish が重なる案件");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "重ねて掲載する依頼",
    });
    const [r1, r2] = await Promise.all([
      Actions.publishWaitingRequest.handler(ctx, {
        item_id: id,
        request_id: created.request_id,
      }),
      Actions.publishWaitingRequest.handler(ctx, {
        item_id: id,
        request_id: created.request_id,
      }),
    ]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    // 実際に掲載したのは片方だけ。もう片方は RETURNING 0件→
    // 再照合で already_published の冪等成功になる。
    expect([r1.already_published, r2.already_published].sort()).toEqual([
      false,
      true,
    ]);
    const [row] = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, created.request_id));
    expect(row!.state).toBe("open");
    expect(row!.publishedAt).not.toBeNull();
  });

  test("publish の競合：読み取り後に終了した依頼へは成功を返さない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createBusyItem(ctx, "publish 中に差し替えられる案件");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "掲載前に差し替えられる依頼",
    });
    // ハンドラの読み取りの後・更新の前に、依頼が終了した状態を
    // 割り込ませる（従来経路の差し替えが割り込む競合の再現）。
    const settled = Actions.publishWaitingRequest
      .handler(ctx, { item_id: id, request_id: created.request_id })
      .then(
        (v) => ({ ok: true as const, v }),
        (e) => ({ ok: false as const, e }),
      );
    await rawDb
      .update(schema.waitingRequests)
      .set({ state: "closed", resolvedAt: new Date() })
      .where(eq(schema.waitingRequests.requestId, created.request_id));
    const res = await settled;
    expect(res.ok).toBe(false);
    const [row] = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, created.request_id));
    expect(row!.state).toBe("closed");
    expect(row!.publishedAt).toBeNull();
  });

  test("unpublish の競合：読み取り後に終了した依頼へは成功を返さない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const id = await createBusyItem(ctx, "unpublish 中に差し替えられる案件");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: id,
      instruction: "取り下げ前に差し替えられる依頼",
      publish: true,
    });
    const settled = Actions.unpublishWaitingRequest
      .handler(ctx, { item_id: id, request_id: created.request_id })
      .then(
        (v) => ({ ok: true as const, v }),
        (e) => ({ ok: false as const, e }),
      );
    await rawDb
      .update(schema.waitingRequests)
      .set({ state: "closed", resolvedAt: new Date() })
      .where(eq(schema.waitingRequests.requestId, created.request_id));
    const res = await settled;
    expect(res.ok).toBe(false);
    const [row] = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, created.request_id));
    expect(row!.state).toBe("closed");
  });

  test("migration 0056：既存の重複 open は掲載済み優先で1件に畳まれる", async () => {
    const { ctx, rawDb, client, dir } = await makeHarness([
      "0056_waiting_request_open_unique.sql",
    ]);
    // 案件1：掲載済み（古い）と未掲載（新しい）の重複。
    // 掲載済みが残り、未掲載が closed になる（掲載済みの依頼が
    // 一覧から消える事故の後片付け）。
    const id1 = await createBusyItem(ctx, "重複 open の後片付け・掲載優先");
    await rawDb.insert(schema.waitingRequests).values({
      itemId: id1,
      requestId: "dup-published-old",
      kind: "confirmation",
      state: "open",
      createdAt: new Date("2026-11-20T00:00:00"),
      updatedAt: new Date("2026-11-20T00:00:00"),
      publishedAt: new Date("2026-11-20T00:00:00"),
    });
    await rawDb.insert(schema.waitingRequests).values({
      itemId: id1,
      requestId: "dup-unpublished-new",
      kind: "confirmation",
      state: "open",
      createdAt: new Date("2026-11-21T00:00:00"),
      updatedAt: new Date("2026-11-21T00:00:00"),
    });
    // 案件2：未掲載同士の重複。新しいほうが残る。
    const id2 = await createBusyItem(ctx, "重複 open の後片付け・新しさ優先");
    await rawDb.insert(schema.waitingRequests).values({
      itemId: id2,
      requestId: "dup2-unpublished-old",
      kind: "confirmation",
      state: "open",
      createdAt: new Date("2026-11-20T00:00:00"),
      updatedAt: new Date("2026-11-20T00:00:00"),
    });
    await rawDb.insert(schema.waitingRequests).values({
      itemId: id2,
      requestId: "dup2-unpublished-new",
      kind: "confirmation",
      state: "open",
      createdAt: new Date("2026-11-21T00:00:00"),
      updatedAt: new Date("2026-11-21T00:00:00"),
    });

    await client.executeMultiple(
      readFileSync(join(dir, "0056_waiting_request_open_unique.sql"), "utf8"),
    );

    const rows1 = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id1));
    expect(rows1.find((r) => r.requestId === "dup-published-old")?.state).toBe(
      "open",
    );
    expect(
      rows1.find((r) => r.requestId === "dup-unpublished-new")?.state,
    ).toBe("closed");
    const rows2 = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id2));
    expect(
      rows2.find((r) => r.requestId === "dup2-unpublished-new")?.state,
    ).toBe("open");
    expect(
      rows2.find((r) => r.requestId === "dup2-unpublished-old")?.state,
    ).toBe("closed");
    // migration 適用後は、直接 INSERT でも open を増やせない。
    await expect(
      (async () => {
        await rawDb.insert(schema.waitingRequests).values({
          itemId: id1,
          requestId: "dup-after-migration",
          kind: "confirmation",
          state: "open",
        });
      })(),
    ).rejects.toThrow();
  });
});

// ===== 再レビュー指摘の修正（item 139 subtask 1060、2026-11-22、
// Codex先生の再レビュー：要修正・高1件）=====
// migration 0056 の重複 open 整理が items.waiting_request_id を
// 参照していなかったため、案件が参照する掲載済みの従来依頼と、
// それより新しい掲載済みの単独依頼が混在すると、従来依頼が
// closed になり、案件の waiting_request_id が閉じた依頼を指した
// ままになった（画面の掲載依頼と「済／やり直し」の照合対象が
// 食い違う）。整理の選定は、案件が参照する open の依頼を最優先
// にし、該当がない場合に掲載状態と新しさで選ぶよう直した。
describe("再レビュー指摘の修正（subtask 1060）", () => {
  test("migration 0056：案件が参照する従来依頼が、新しい掲載済み単独依頼より優先して残る", async () => {
    const { ctx, rawDb, client, dir } = await makeHarness([
      "0056_waiting_request_open_unique.sql",
    ]);
    const id = await createBusyItem(ctx, "参照中の従来依頼と単独依頼が混在する案件");
    // 従来経路で対応待ちへ入れ、案件が参照する掲載済みの従来
    // 依頼を作る（0055 のトリガーで published_at = created_at）。
    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const [itemBefore] = await rawDb
      .select({ waitingRequestId: schema.items.waitingRequestId })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    const conventionalId = itemBefore!.waitingRequestId!;
    const [conventional] = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, conventionalId));
    expect(conventional!.state).toBe("open");
    expect(conventional!.publishedAt).not.toBeNull();

    // それより新しい掲載済みの単独依頼が混在した状態を作る
    // （旧版で createWaitingRequest の作成前チェックと INSERT の
    // 間に従来依頼が作られた場合に残り得るデータの再現）。
    const newer = new Date(conventional!.createdAt.getTime() + 24 * 3600 * 1000);
    await rawDb.insert(schema.waitingRequests).values({
      itemId: id,
      requestId: "standalone-newer-published",
      kind: "confirmation",
      state: "open",
      createdAt: newer,
      updatedAt: newer,
      publishedAt: newer,
      instruction: "後から作られた単独依頼",
    });

    await client.executeMultiple(
      readFileSync(join(dir, "0056_waiting_request_open_unique.sql"), "utf8"),
    );

    // 案件が参照する従来依頼が残り、単独依頼が closed になる。
    const rows = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id));
    expect(rows.find((r) => r.requestId === conventionalId)?.state).toBe(
      "open",
    );
    expect(
      rows.find((r) => r.requestId === "standalone-newer-published")?.state,
    ).toBe("closed");
    // 掲載される依頼IDと案件側の参照が一致する。
    const [itemAfter] = await rawDb
      .select({ waitingRequestId: schema.items.waitingRequestId })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    expect(itemAfter!.waitingRequestId).toBe(conventionalId);
    const s = await summaryItem(ctx, id);
    expect(s.waiting_listed).toBe(true);
    expect(s.waiting_request?.request_id).toBe(conventionalId);
    // ↑の2つの検証（掲載依頼ID＝conventionalId、案件の参照＝
    // conventionalId）で、掲載される依頼と案件側の参照の一致が
    // 保証される。
  });

  test("migration 0056：参照優先は掲載状態より強い（参照先が未掲載でも残る）", async () => {
    const { ctx, rawDb, client, dir } = await makeHarness([
      "0056_waiting_request_open_unique.sql",
    ]);
    const id = await createBusyItem(ctx, "参照先が未掲載の案件");
    await Actions.updateItem.handler(ctx, { id, status: "対応待ち" });
    const [itemBefore] = await rawDb
      .select({ waitingRequestId: schema.items.waitingRequestId })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    const conventionalId = itemBefore!.waitingRequestId!;
    const [conventional] = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.requestId, conventionalId));
    // 参照先の従来依頼を未掲載の状態に倒し、それより新しい
    // 掲載済みの単独依頼を混在させる。掲載状態だけの選定なら
    // 単独依頼が勝つが、参照優先で従来依頼が残らなければ
    // ならない。
    await rawDb
      .update(schema.waitingRequests)
      .set({ publishedAt: null })
      .where(eq(schema.waitingRequests.requestId, conventionalId));
    const newer = new Date(conventional!.createdAt.getTime() + 24 * 3600 * 1000);
    await rawDb.insert(schema.waitingRequests).values({
      itemId: id,
      requestId: "standalone-published-over-referenced",
      kind: "confirmation",
      state: "open",
      createdAt: newer,
      updatedAt: newer,
      publishedAt: newer,
    });

    await client.executeMultiple(
      readFileSync(join(dir, "0056_waiting_request_open_unique.sql"), "utf8"),
    );

    const rows = await rawDb
      .select()
      .from(schema.waitingRequests)
      .where(eq(schema.waitingRequests.itemId, id));
    expect(rows.find((r) => r.requestId === conventionalId)?.state).toBe(
      "open",
    );
    expect(
      rows.find((r) => r.requestId === "standalone-published-over-referenced")
        ?.state,
    ).toBe("closed");
    const [itemAfter] = await rawDb
      .select({ waitingRequestId: schema.items.waitingRequestId })
      .from(schema.items)
      .where(eq(schema.items.id, id));
    expect(itemAfter!.waitingRequestId).toBe(conventionalId);
  });
});
